import "server-only";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { checkServerIdentity, type PeerCertificate } from "node:tls";
import postgres from "postgres";
import { resolveTenantKnowledgeCredential, validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";
import type { LearningCatalog } from "@/app/_lib/learning-structure";
import type { LearningPlanSnapshot } from "@/app/_lib/learning-comparison";
import { comparedPlanCurrent, type ComparedLearningPlan } from "@/app/_lib/learning-comparison-plan";
import type { StoredConversationIntent } from "@/app/_lib/conversation-intent";
import { parseReviewQueueRequest, parseReviewQueueRows, type ReviewQueueRequest, parseReviewDetailRequest, parseReviewDetailResult, type ReviewDetailRequest } from "@/app/_lib/review-queue-contract";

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

// STEP 06B-1: metadata only. Reuse the existing writer's TLS, identity, ACL and read-only transaction.
// This is an internal server function, not an authorization boundary by itself.
const REVIEW_QUEUE_BODY = "\nbegin\n if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_limit is null or p_limit not between 1 and 50 or (p_after_at is null)<>(p_after_id is null) or (p_after_at is not null and not isfinite(p_after_at)) then return; end if;\n if p_kind='proposal' then\n  return query select r.id,r.conversation_id,r.source_message_id,r.status,r.version,r.created_at from ai_knowledge.change_requests r\n   where r.client_id=p_client and r.status in ('draft','pending','conflict') and (p_after_at is null or (r.created_at,r.id)<(p_after_at,p_after_id))\n   order by r.created_at desc,r.id desc limit p_limit;\n else\n  return query select m.id,m.conversation_id,m.id,m.intent,null::bigint,m.created_at from ai_knowledge.conversation_messages m\n   where m.client_id=p_client and m.role='user' and m.intent='review_overflow' and (p_after_at is null or (m.created_at,m.id)<(p_after_at,p_after_id))\n   order by m.created_at desc,m.id desc limit p_limit;\n end if;\nend; ";
export async function readConversationReviewQueue(config:ConversationWriter,input:ReviewQueueRequest,signal:AbortSignal) {
  const request=parseReviewQueueRequest(input);
  if(!request||request.clientId!==config.id)throw Error("REVIEW_QUEUE_INVALID_INPUT");
  if(signal.aborted)throw Error("REQUEST_ABORTED");
  const page=await withWriter(config,async sql=>{
    if(signal.aborted)throw Error("REQUEST_ABORTED");
    const role=config.id+"_review_exec",expected=REVIEW_QUEUE_BODY.replaceAll("__CLIENT_ID__",config.id);
    const [check]=await sql<{allowed:boolean}[]>`select exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer)') and r.rolname=${role} and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) q(x))) and p.prosrc=${expected} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=current_user)) or (a.grantee<>p.proowner and a.is_grantable))))
    and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=${role})
    and not has_schema_privilege(${role}::name,'ai_knowledge','CREATE')
    and not exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(${role}::name,n.oid,'USAGE,CREATE'))
    and not exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(${role}::name,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(${role}::name,x.oid,'INSERT,UPDATE,REFERENCES') or (x.relname not in ('conversation_messages','change_requests') and has_any_column_privilege(${role}::name,x.oid,'SELECT'))))
    and not exists(select 1 from pg_attribute a join pg_class x on x.oid=a.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and a.attnum>0 and not a.attisdropped and ((x.relname='conversation_messages' and a.attname not in ('client_id','id','conversation_id','role','intent','created_at')) or (x.relname='change_requests' and a.attname not in ('client_id','id','conversation_id','source_message_id','status','version','created_at'))) and has_column_privilege(${role}::name,x.oid,a.attnum,'SELECT'))
    and not has_column_privilege(${role}::name,'ai_knowledge.conversation_messages','content','SELECT') and not has_column_privilege(${role}::name,'ai_knowledge.conversation_messages','billing_request_id','SELECT') and not has_column_privilege(${role}::name,'ai_knowledge.change_requests','proposed_by','SELECT') and not has_column_privilege(${role}::name,'ai_knowledge.change_requests','structure_billing_request_id','SELECT')
    and (select count(*) from pg_policy p where p.polname='review_queue_metadata_read' and p.polcmd='r' and p.polroles=array[(select oid from pg_roles where rolname=${role})] and p.polrelid in(to_regclass('ai_knowledge.change_requests'),to_regclass('ai_knowledge.conversation_messages')))=2
    and (select count(*) from pg_index where indexrelid in(to_regclass('ai_knowledge.review_queue_requests_idx'),to_regclass('ai_knowledge.review_queue_overflow_idx')) and indisvalid and indisready)=2 as allowed`;
    if(check?.allowed!==true)throw Error("REVIEW_QUEUE_BOUNDARY_INVALID");
    if(signal.aborted)throw Error("REQUEST_ABORTED");
    const rows=await sql`select review_id,conversation_id,source_message_id,review_status,request_version::text as request_version,
      case when created_at >= '1000-01-01T00:00:00Z'::timestamptz and created_at < '10000-01-01T00:00:00Z'::timestamptz then to_char(created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') else null end as created_at
      from ai_knowledge.read_review_queue_v1(${config.id},${request.kind},${request.cursor?.createdAt??null}::timestamptz,${request.cursor?.reviewId??null}::uuid,${request.limit}::integer) as q
      order by q.created_at desc,q.review_id desc`;
    if(signal.aborted)throw Error("REQUEST_ABORTED");
    return parseReviewQueueRows(rows,request);
  },true);
  if(signal.aborted)throw Error("REQUEST_ABORTED");
  return page;
}

// STEP 06B-2B-1: selected detail, with the previously verified private RPC boundary.
const REVIEW_DETAIL_BODY = "\ndeclare r record; m record; item_count bigint; item_bytes bigint; items jsonb:='[]'::jsonb; source jsonb:=null; result jsonb; at_time timestamptz; cv uuid; state text;\nbegin\n if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_review_id is null or (p_kind='proposal' and (p_version is null or p_version<=0)) or (p_kind='overflow' and p_version is not null) then return '{\"status\":\"invalid\"}'::jsonb; end if;\n if p_kind='proposal' then\n  select q.id,q.conversation_id,q.source_message_id,q.status,q.version,q.created_at into r from ai_knowledge.change_requests q where q.client_id=p_client and q.id=p_review_id and q.status in ('draft','pending','conflict');\n  if not found then return '{\"status\":\"not_found\"}'::jsonb; end if;\n  if r.version is distinct from p_version then return '{\"status\":\"stale\"}'::jsonb; end if;\n  cv:=r.conversation_id;state:=r.status;at_time:=r.created_at;\n  if r.source_message_id is not null then\n   select q.id,q.intent,q.content into m from ai_knowledge.conversation_messages q where q.client_id=p_client and q.conversation_id=r.conversation_id and q.id=r.source_message_id and q.role='user' and q.intent<>'review_overflow';\n   if not found then return '{\"status\":\"invalid\"}'::jsonb; end if;\n   if octet_length(m.content)>65536 then return '{\"status\":\"too_large\"}'::jsonb; end if;\n   source:=jsonb_build_object('messageId',m.id,'intent',m.intent,'content',m.content);\n  end if;\n  -- Look ahead before constructing JSON. No truncated detail can masquerade as a complete proposal.\n  select count(*) into item_count from (select i.id from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id limit 51) bounded;\n  if item_count>50 then return '{\"status\":\"too_large\"}'::jsonb; end if;\n  if item_count=0 then return '{\"status\":\"invalid\"}'::jsonb; end if;\n  select sum(coalesce(octet_length(i.before_snapshot::text),0)::bigint+octet_length(i.proposed_snapshot::text)::bigint) into item_bytes from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id;\n  if item_bytes is null or item_bytes>196608 then return '{\"status\":\"too_large\"}'::jsonb; end if;\n  select jsonb_agg(jsonb_build_object('itemId',i.id,'targetType',i.target_type,'targetId',i.target_id,'operation',i.operation,'baseRevisionNo',i.base_revision_no,'beforeSnapshot',i.before_snapshot,'proposedSnapshot',i.proposed_snapshot,'proposedMinimumRole',i.proposed_minimum_role,'requiredApprovalRole',i.required_approval_role,'status',i.status) order by i.id) into items from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id;\n  if jsonb_array_length(items) is distinct from item_count then return '{\"status\":\"invalid\"}'::jsonb; end if;\n else\n  select q.id,q.conversation_id,q.intent,q.content,q.created_at into m from ai_knowledge.conversation_messages q where q.client_id=p_client and q.id=p_review_id and q.role='user' and q.intent='review_overflow';\n  if not found then return '{\"status\":\"not_found\"}'::jsonb; end if;\n  if octet_length(m.content)>65536 then return '{\"status\":\"too_large\"}'::jsonb; end if;\n  cv:=m.conversation_id;state:=m.intent;at_time:=m.created_at;\n  source:=jsonb_build_object('messageId',m.id,'intent',m.intent,'content',m.content);\n end if;\n if not isfinite(at_time) or at_time<'1000-01-01T00:00:00Z'::timestamptz or at_time>='10000-01-01T00:00:00Z'::timestamptz then return '{\"status\":\"invalid\"}'::jsonb; end if;\n result:=jsonb_build_object('status','ok','detail',jsonb_build_object('kind',p_kind,'reviewId',p_review_id,'conversationId',cv,'reviewStatus',state,'requestVersion',p_version::text,'createdAt',to_char(at_time at time zone 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"'),'source',source,'items',items));\n if octet_length(result::text)>262144 then return '{\"status\":\"too_large\"}'::jsonb; end if;\n return result;\nend; ";
export async function readConversationReviewDetail(config:ConversationWriter,input:ReviewDetailRequest,signal:AbortSignal) {
  const request=parseReviewDetailRequest(input);
  if(!request||request.clientId!==config.id)throw Error("REVIEW_DETAIL_INVALID_INPUT");
  if(signal.aborted)throw Error("REQUEST_ABORTED");
  const result=await withWriter(config,async sql=>{
    if(signal.aborted)throw Error("REQUEST_ABORTED");
    const role=config.id+"_detail_exec",meta=config.id+"_review_exec",expected=REVIEW_DETAIL_BODY.replaceAll("__CLIENT_ID__",config.id);
   const [check]=await sql<{allowed:boolean}[]>`select exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_review_detail_v1(text,text,uuid,bigint)') and r.rolname=${role} and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) q(x))) and p.prosrc=${expected} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=current_user)) or (a.grantee<>p.proowner and a.is_grantable))))
    and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=${role})
    and not has_schema_privilege(${role}::name,'ai_knowledge','CREATE')
    and not exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(${role}::name,n.oid,'USAGE,CREATE'))
    and not exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(${role}::name,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(${role}::name,x.oid,'INSERT,UPDATE,REFERENCES') or has_table_privilege(current_user,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(current_user,x.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
    and not exists(select 1 from pg_attribute k join pg_class x on x.oid=k.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and k.attnum>0 and not k.attisdropped and has_column_privilege(${role}::name,x.oid,k.attnum,'SELECT') is distinct from (case x.relname when 'change_requests' then k.attname in ('client_id','id','conversation_id','source_message_id','status','version','created_at') when 'change_items' then k.attname in ('client_id','id','change_request_id','target_type','target_id','operation','base_revision_no','before_snapshot','proposed_snapshot','proposed_minimum_role','required_approval_role','status') when 'conversation_messages' then k.attname in ('client_id','id','conversation_id','role','intent','content','created_at') else false end))
    and not has_column_privilege(${meta}::name,'ai_knowledge.conversation_messages','content','SELECT') and not has_any_column_privilege(${meta}::name,'ai_knowledge.change_items','SELECT') and not has_function_privilege(${meta}::name,'ai_knowledge.read_review_detail_v1(text,text,uuid,bigint)','EXECUTE')
    and (select count(*) from pg_policy p where p.polname='review_detail_read' and p.polcmd='r' and p.polroles=array[(select oid from pg_roles where rolname=${role})] and p.polrelid in(to_regclass('ai_knowledge.change_requests'),to_regclass('ai_knowledge.change_items'),to_regclass('ai_knowledge.conversation_messages')))=3 as allowed`;
    if(check?.allowed!==true)throw Error("REVIEW_DETAIL_BOUNDARY_INVALID");
    if(signal.aborted)throw Error("REQUEST_ABORTED");
    const rows=await sql<{result:unknown}[]>`select ai_knowledge.read_review_detail_v1(${config.id},${request.kind},${request.reviewId}::uuid,${request.requestVersion}::bigint) as result`;
    if(signal.aborted)throw Error("REQUEST_ABORTED");
    if(rows.length!==1)throw Error("REVIEW_DETAIL_INVALID_RESULT");
    return parseReviewDetailResult(rows[0].result,request);
  },true);
  if(signal.aborted)throw Error("REQUEST_ABORTED");
  return result;
}
