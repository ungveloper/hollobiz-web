import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import postgres from "postgres";
import { resolveTenantKnowledgeCredential, validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";
import type { LearningCatalog } from "@/app/_lib/learning-structure";
import type { LearningPlanSnapshot } from "@/app/_lib/learning-comparison";
import { comparedPlanCurrent, type ComparedLearningPlan } from "@/app/_lib/learning-comparison-plan";
import type { StoredConversationIntent } from "@/app/_lib/conversation-intent";

export function resolveConversationWriter(id: unknown, env: NodeJS.ProcessEnv = process.env) {
  return resolveTenantKnowledgeCredential(id, "CONVERSATION", env);
}
export type ConversationWriter = NonNullable<ReturnType<typeof resolveConversationWriter>>;
export type ConversationTurn = { conversationId:string; userId:string; assistantId:string; token:string };
const sign=(config:ConversationWriter,actor:string,id:string)=>createHmac("sha256",config.password).update(JSON.stringify(["conversation-v1",config.id,config.project,actor,id])).digest("hex");
// The browser may carry a signed continuation, never a trusted actor or conversation ID.
export function makeConversationTurn(config:ConversationWriter,actor:string,token:unknown):ConversationTurn|null {
  if(!validKnowledgeCursor(actor))return null;
  let id:string;
  if(token===undefined)id=randomUUID();
  else {
    if(typeof token!=="string"||! /^[0-9a-f-]{36}\.[a-f0-9]{64}$/.test(token))return null;
    const [candidate,mac]=token.split(".");
    if(!validKnowledgeCursor(candidate)||!timingSafeEqual(Buffer.from(mac,"hex"),Buffer.from(sign(config,actor,candidate),"hex")))return null;
    id=candidate;
  }
  return {conversationId:id,userId:randomUUID(),assistantId:randomUUID(),token:`${id}.${sign(config,actor,id)}`};
}
export function sameConversationWriter(a:ConversationWriter,b:ConversationWriter|null) {
  return !!b&&a.id===b.id&&a.project===b.project&&a.host===b.host&&a.ca===b.ca&&a.password===b.password;
}

// Check actual role, function ownership, identity, narrow grants and TLS for every connection.
async function withWriter<T>(config:ConversationWriter,work:(sql:Awaited<ReturnType<ReturnType<typeof postgres>["reserve"]>>)=>Promise<T>,readOnly:boolean) {
  const host=config.host, role=`${config.id}_conv_write`, executor=`${config.id}_conv_exec`;
  const db=postgres({host,port:5432,database:"postgres",username:`${role}.${config.project}`,password:config.password,
    ssl:{ca:config.ca,rejectUnauthorized:true,servername:host,checkServerIdentity:(_name:string,peer:PeerCertificate)=>checkServerIdentity(host,peer)},
    max:1,connect_timeout:10,idle_timeout:5,prepare:false,fetch_types:false,onnotice:()=>undefined});
  const deadline=setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},15000);
  try {
    const sql=await db.reserve();
    try {
      if(readOnly)await sql`begin read only`;else await sql`begin isolation level read committed`;
      try {
        await sql`set local statement_timeout='8s'`;
        await sql`set local lock_timeout='3s'`;
        const [check]=await sql<{allowed:boolean}[]>`select current_user=${role} and session_user=current_user
          and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
          and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user)
          and not exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(current_user,n.oid,'USAGE,CREATE'))
          and not has_schema_privilege(current_user,'ai_knowledge','CREATE')
          and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='ai_knowledge' and c.relkind='r' and (not c.relrowsecurity or has_table_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(current_user,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
          and (select count(*) from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid in (to_regprocedure('ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)'),to_regprocedure('ai_knowledge.conversation_writer_identity_v1()'),to_regprocedure('ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)')) and p.prosecdef and r.rolname=${executor} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(a.oid,p.oid,'EXECUTE')))=3 and not coalesce(has_function_privilege(current_user,to_regprocedure('ai_knowledge.record_learning_draft_v1(text,uuid,uuid,uuid,uuid,uuid,jsonb)'),'EXECUTE'),true) and not coalesce(has_function_privilege(current_user,to_regprocedure('ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb)'),'EXECUTE'),true) and not coalesce(has_function_privilege(current_user,to_regprocedure('ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'),'EXECUTE'),true)
          and not coalesce(has_function_privilege(current_user,to_regprocedure('ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'),'EXECUTE'),true)
          and not coalesce(has_function_privilege(current_user,to_regprocedure('ai_knowledge.check_learning_pending_v1(text,uuid)'),'EXECUTE'),true)
          and (select count(*) from pg_policy a where a.polname='learning_review_insert' and a.polcmd='a' and a.polpermissive and a.polqual is null and a.polwithcheck is not null and a.polroles=array[(select oid from pg_roles where rolname=${executor})] and a.polrelid in (to_regclass('ai_knowledge.change_requests'),to_regclass('ai_knowledge.change_items')))=2
          and not exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relname in ('change_requests','change_items') and (has_table_privilege(${executor}::name,a.oid,'UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(${executor}::name,a.oid,'UPDATE')))
          and exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and p.provolatile='v' and r.rolname=${executor} and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))
          and exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.learning_pending_targets_idx') and indisvalid and indisready)
          and (select count(*) from pg_index where indexrelid in (to_regclass('ai_knowledge.learning_pending_scope_idx'),to_regclass('ai_knowledge.learning_pending_scope_unknown_idx')) and indisvalid and indisready)=2
          and exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.learning_scope_keys_v1(jsonb)') and not p.prosecdef and p.proisstrict and p.provolatile='i' and r.rolname=${config.id+"_match_exec"} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(${executor}::name,p.oid,'EXECUTE') and not has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(a.oid,p.oid,'EXECUTE')))
          and exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.check_learning_pending_v1(text,uuid)') and p.prosecdef and p.provolatile='v' and r.rolname=${config.id+"_match_exec"} and position('learning_scope_keys_v1' in p.prosrc)>0 and position('Explicit model uncertainty' in p.prosrc)>0)
          and exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and p.prosecdef and p.provolatile='v' and r.rolname=${executor} and position('fact_context' in p.prosrc)>0 and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.grantee=0 and a.privilege_type='EXECUTE'))
          and not coalesce(has_function_privilege(current_user,to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)'),'EXECUTE'),true) and not coalesce(has_function_privilege(current_user,to_regprocedure('ai_knowledge.read_learning_catalog_v1(text,text)'),'EXECUTE'),true) as allowed`;
        if(check?.allowed!==true)throw Error("CONVERSATION_ROLE_INVALID");
        const [identity]=await sql<{client_id:string|null}[]>`select ai_knowledge.conversation_writer_identity_v1() as client_id`;
        if(identity?.client_id!==config.id)throw Error("CONVERSATION_IDENTITY_INVALID");
        const result=await work(sql);
        await sql`commit`;
        return result;
      }catch(error){await sql`rollback`.catch(()=>undefined);throw error;}
    }finally{await sql.release();}
  }finally{clearTimeout(deadline);await db.end({timeout:0}).catch(()=>undefined);}
}
export async function checkConversationWriter(config:ConversationWriter){await withWriter(config,async()=>true,true);}
export async function saveCompletedConversation(config:ConversationWriter,actor:string,turn:ConversationTurn,input:string,output:string,intent:StoredConversationIntent,billingId:string,draft?:{plan:ComparedLearningPlan;billingId:string;snapshot:LearningPlanSnapshot;catalog:LearningCatalog}) {
  if(!validKnowledgeCursor(actor)||!validKnowledgeCursor(turn.conversationId)||!validKnowledgeCursor(turn.userId)||!validKnowledgeCursor(turn.assistantId)||!validKnowledgeCursor(billingId)||!input.trim()||input.length>4000||Buffer.byteLength(input)>16000||!output.trim()||Buffer.byteLength(output)>65536)throw Error("CONVERSATION_INPUT_INVALID");
  if(draft&&(!validKnowledgeCursor(draft.billingId)||draft.billingId===billingId||draft.plan.intent!==intent||!(intent==="learning"||intent==="mixed")||draft.plan.proposals.length<1||draft.plan.proposals.length>8||!comparedPlanCurrent(draft.plan,draft.snapshot)||Buffer.byteLength(JSON.stringify(draft.plan))>65536))throw Error("LEARNING_DRAFT_INVALID");
  return await withWriter(config,async sql=>{
    const rows=await sql<{code:string}[]>`select ai_knowledge.record_completed_turn_v1(${config.id},${actor}::uuid,${turn.conversationId}::uuid,${turn.userId}::uuid,${turn.assistantId}::uuid,${input},${output},${intent},${billingId}::uuid) as code`;
    if(rows.length!==1||! ["SAVED","ALREADY_SAVED"].includes(rows[0].code))throw Error("CONVERSATION_WRITE_FAILED");
    if(draft){
      const staged=await sql<{code:string}[]>`select ai_knowledge.record_learning_draft_v5(${config.id},${actor}::uuid,${turn.conversationId}::uuid,${turn.userId}::uuid,${billingId}::uuid,${draft.billingId}::uuid,${JSON.stringify(draft.plan)}::text::jsonb,${JSON.stringify("coverage" in draft.snapshot?draft.snapshot.approvedEntries:draft.snapshot.entries)}::text::jsonb,${JSON.stringify(draft.catalog)}::text::jsonb) as code`;
      if(staged.length!==1||!["SAVED","ALREADY_SAVED","REVIEW_REQUIRED"].includes(staged[0].code))throw Error("LEARNING_DRAFT_WRITE_FAILED");
      if(staged[0].code==="REVIEW_REQUIRED")return "REVIEW_REQUIRED" as const;
    }
    return true;
  },false);
}
