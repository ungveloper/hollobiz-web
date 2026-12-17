import "server-only";
import { createClientAuth, getClientAccessIdentity } from "@/app/_lib/client-supabase-auth";
import type { ClientMembership } from "@/app/_lib/client-auth-access";
import { withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { resolveKnowledgeReader, readRoleScopedLearningContext, validKnowledgeClientId, validKnowledgeCursor, type KnowledgeReader } from "@/app/_lib/client-knowledge-reader";
import { buildApprovedAnswerInput, parseAnswerMessages } from "@/app/_lib/approved-answer-context";

type Identity = { actorId:string; role:ClientMembership["role"] };
type Binding = { reader:KnowledgeReader; project:string|null; model:string|null; fingerprint:string|null };
type Failure = {ok:false;code:"INVALID_REQUEST"|"ACCESS_DENIED"|"KNOWLEDGE_UNAVAILABLE"|"REQUEST_ABORTED"};
type Result = Failure | {ok:true;clientId:string;actorId:string;role:ClientMembership["role"];answerInput:string};
const fail=(code:Failure["code"]):Failure=>({ok:false,code});
const sameIdentity=(a:Identity,b:Identity|null)=>b!==null&&a.actorId===b.actorId&&a.role===b.role;
function binding(id:string):Binding|null {
  const reader=resolveKnowledgeReader(id);
  if(!reader||reader.id!==id)return null;
  if(isBudgetClient(id))return {reader,project:null,model:null,fingerprint:null};
  const runtime=resolveNewClientRuntime(id);
  if(!runtime||runtime.id!==id||runtime.project!==reader.project||runtime.host!==reader.host||runtime.ca!==reader.ca)return null;
  const fingerprint=runtimeFingerprint(runtime);
  if(!fingerprint)return null;
  return {reader,project:runtime.project,model:runtime.model,fingerprint};
}
function sameBinding(a:Binding,b:Binding|null) {
  return b!==null&&a.project===b.project&&a.model===b.model&&a.fingerprint===b.fingerprint&&
    a.reader.id===b.reader.id&&a.reader.project===b.reader.project&&a.reader.host===b.reader.host&&a.reader.ca===b.reader.ca&&a.reader.password===b.reader.password;
}

// Server-internal read foundation, NOT an API or durable authorization token.
// No caller-supplied actor/role, no root session, no membership claim, no billing,
// no provider or conversation write. Use one current message only: old browser
// assistant history may contain knowledge from a previous privilege level.
// Future customer admission/release must independently repeat live authorization.
export async function readAuthorizedClientAnswerContext(clientId:unknown,message:unknown,signal:AbortSignal):Promise<Result> {
  if(!validKnowledgeClientId(clientId))return fail("INVALID_REQUEST");
  const messages=parseAnswerMessages([{role:"user",text:message}]);
  if(!messages)return fail("INVALID_REQUEST");
  if(signal.aborted)return fail("REQUEST_ABORTED");
  try {
    const auth=await createClientAuth(false);
    if(!auth)return fail("ACCESS_DENIED");
    const identity=async():Promise<Identity|null>=>{
      const access=await getClientAccessIdentity(auth,false);
      const role=access?.memberships.find(m=>m.clientId===clientId)?.role;
      if(!access||!validKnowledgeCursor(access.userId)||!(role==="owner"||role==="admin"||role==="staff"||role==="public"))return null;
      return {actorId:access.userId,role};
    };
    // Reject unrelated callers before acquiring a tenant runtime lock.
    const initial=await identity();
    if(!initial)return fail("ACCESS_DENIED");
    if(signal.aborted)return fail("REQUEST_ABORTED");
    const checked=await withRuntimeLock<Result>(clientId,async sql=>{
      if(signal.aborted)return fail("REQUEST_ABORTED");
      if(!sameIdentity(initial,await identity()))return fail("ACCESS_DENIED");
      const config=binding(clientId);
      if(!config)return fail("KNOWLEDGE_UNAVAILABLE");
      const authorizeConfig=async()=>{
        const rows=await sql<{allowed:boolean}[]>`select platform.authorize_client_knowledge_config_v1(${clientId},${config.project}::text,${config.model}::text,${config.fingerprint}::text) as allowed`;
        return rows.length===1&&rows[0].allowed===true;
      };
      if(!await authorizeConfig())return fail("KNOWLEDGE_UNAVAILABLE");
      if(signal.aborted)return fail("REQUEST_ABORTED");
      const result=await readRoleScopedLearningContext(config.reader,initial.role,messages[0].text);
      const answerInput=buildApprovedAnswerInput(messages,result);
      if(signal.aborted)return fail("REQUEST_ABORTED");
      if(!await authorizeConfig()||!sameBinding(config,binding(clientId)))return fail("KNOWLEDGE_UNAVAILABLE");
      if(!sameIdentity(initial,await identity()))return fail("ACCESS_DENIED");
      if(signal.aborted)return fail("REQUEST_ABORTED");
      if(!sameBinding(config,binding(clientId)))return fail("KNOWLEDGE_UNAVAILABLE");
      // This remains private server context. Do not serialize to a customer.
      return {ok:true,clientId,actorId:initial.actorId,role:initial.role,answerInput};
    });
    return signal.aborted?fail("REQUEST_ABORTED"):checked;
  }catch{return fail(signal.aborted?"REQUEST_ABORTED":"KNOWLEDGE_UNAVAILABLE");}
}
