import "server-only";
import { getClientAccess } from "@/app/_lib/client-supabase-auth";
import { withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { readApprovedKnowledge, resolveKnowledgeReader, validKnowledgeClientId, validKnowledgeCursor, validKnowledgeLimit, type ApprovedKnowledge } from "@/app/_lib/client-knowledge-reader";

type Result = {ok:true;entries:ApprovedKnowledge[]}|{ok:false;code:"INVALID_REQUEST"|"ACCESS_DENIED"|"CONNECTION_REVERIFY_REQUIRED"|"KNOWLEDGE_UNAVAILABLE"};
// Not an HTTP route. The customer identity is separate from platform admin identity.
// No caller-provided role, actor, credential, SQL or provider request.
export async function queryClientKnowledge(id:unknown, after:unknown=null, limit:unknown=20):Promise<Result> {
  if(!validKnowledgeClientId(id)||(after!==null&&!validKnowledgeCursor(after))||!validKnowledgeLimit(limit))return {ok:false,code:"INVALID_REQUEST"};
  try {
    const first=await getClientAccess();
    const membership=first?.memberships.find(m=>m.clientId===id);
    if(!first||!membership)return {ok:false,code:"ACCESS_DENIED"};
    return await withRuntimeLock<Result>(id,async sql=>{
      // getClientAccess(claim=false) is read-only and does not acquire the same advisory lock.
      const live=await getClientAccess();
      const role=live?.memberships.find(m=>m.clientId===id)?.role;
      if(!live||live.email!==first.email||!role||role!==membership.role)return {ok:false,code:"ACCESS_DENIED"};
      const reader=resolveKnowledgeReader(id);
      if(!reader)return {ok:false,code:"KNOWLEDGE_UNAVAILABLE"};
      const legacy=id==="hollobiz"||id==="cheongmaek";
      const runtime=legacy?null:resolveNewClientRuntime(id);
      const fingerprint=runtime?runtimeFingerprint(runtime):null;
      if(!legacy&&(!runtime||!fingerprint||runtime.project!==reader.project||runtime.host!==reader.host||runtime.ca!==reader.ca))return {ok:false,code:"CONNECTION_REVERIFY_REQUIRED"};
      const [bound]=await sql<{allowed:boolean}[]>`select platform.authorize_client_knowledge_config_v1(${id},${legacy?null:reader.project},${runtime?.model??null},${fingerprint}) as allowed`;
      if(bound?.allowed!==true)return {ok:false,code:"CONNECTION_REVERIFY_REQUIRED"};
      const entries=await readApprovedKnowledge(reader,role,after,limit);
      const final=await getClientAccess();
      if(!final||final.email!==live.email||final.memberships.find(m=>m.clientId===id)?.role!==role)return {ok:false,code:"ACCESS_DENIED"};
      // No result is released if the central commit fails or is uncertain.
      return {ok:true,entries};
    });
  } catch { return {ok:false,code:"KNOWLEDGE_UNAVAILABLE"}; }
}
