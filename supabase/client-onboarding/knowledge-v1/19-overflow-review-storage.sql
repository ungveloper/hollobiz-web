-- STEP 05F-3C-3A | __CLIENT_ID__ | review marker only; never a learning draft or proof of a fact.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec';
begin
 if current_setting('server_encoding')<>'UTF8' or current_setting('transaction_isolation')<>'read committed' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)') and a.rolname=e and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and f.prosrc=$expected_turn$
declare n bigint;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null or p_assistant is null or p_user=p_assistant or p_billing is null or p_input is null or p_input !~ '[^[:space:]]' or length(p_input)>4000 or octet_length(p_input)>16000 or p_output is null or p_output !~ '[^[:space:]]' or octet_length(p_output)>65536 or p_intent is null or p_intent not in ('general','question','learning','mixed','uncertain','unclassified') then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from ai_billing.requests where request_id=p_billing and client_id=p_client and actor_user_id=p_actor and status='completed' and cost_status in ('estimated','unavailable')) then return 'BILLING_NOT_SETTLED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 if exists(select 1 from ai_knowledge.conversations where id=p_conversation and (actor_user_id<>p_actor or client_id<>p_client or status<>'active' or mode<>'auto')) then return 'ACCESS_DENIED'; end if;
 if exists(select 1 from ai_knowledge.conversation_messages where id in (p_user,p_assistant) or billing_request_id=p_billing) then
  if exists(select 1 from ai_knowledge.conversations c join ai_knowledge.conversation_messages u on u.client_id=c.client_id and u.conversation_id=c.id join ai_knowledge.conversation_messages a on a.client_id=c.client_id and a.conversation_id=c.id and a.seq=u.seq+1 where c.id=p_conversation and c.client_id=p_client and c.actor_user_id=p_actor and u.id=p_user and u.role='user' and u.content=p_input and u.intent=p_intent and u.billing_request_id is null and a.id=p_assistant and a.role='assistant' and a.content=p_output and a.billing_request_id=p_billing) then return 'ALREADY_SAVED'; end if;
  return 'CONFLICT';
 end if;
 if not exists(select 1 from ai_knowledge.conversations where id=p_conversation and client_id=p_client) then insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(p_conversation,p_client,p_actor,'auto'); end if;
 select coalesce(max(seq),0) into n from ai_knowledge.conversation_messages where client_id=p_client and conversation_id=p_conversation;
 if n>9223372036854775805 then raise exception 'Conversation sequence exhausted'; end if;
 insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,billing_request_id,intent) values(p_user,p_client,p_conversation,n+1,'user',p_input,null,p_intent),(p_assistant,p_client,p_conversation,n+2,'assistant',p_output,p_billing,null);
 update ai_knowledge.conversations set updated_at=clock_timestamp() where client_id=p_client and id=p_conversation;
 return 'SAVED';
exception when unique_violation then return 'CONFLICT';
end; $expected_turn$) then raise exception 'STOP: previous turn body or owner mismatch'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and a.rolname=e and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and f.prosrc=$expected_v3$
declare source text; source_intent text; proposal jsonb; attr jsonb; fact jsonb; snapshot jsonb; snapshots jsonb:='[]'::jsonb; seen text[]:=array[]::text[]; span_starts integer[]:=array[]::integer[]; span_ends integer[]:=array[]::integer[]; pos integer; finish_pos integer; idx integer; item_id uuid; matching integer:=0; fact_text text; comparison jsonb; target jsonb; kind text; target_count integer; actual_entries jsonb; actual_catalog jsonb; fingerprint text; hint jsonb; hint_key text; fact_context jsonb; context_key text; context_part text;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null or p_answer_billing is null or p_structure_billing is null or p_answer_billing=p_structure_billing or jsonb_typeof(p_plan) is distinct from 'object' or octet_length(p_plan::text)>65536 then return 'INVALID_INPUT'; end if;
 if not (p_plan ?& array['intent','proposals']) or (select count(*) from jsonb_object_keys(p_plan))<>2 or p_plan->>'intent' is null or p_plan->>'intent' not in ('learning','mixed') or jsonb_typeof(p_plan->'proposals') is distinct from 'array' then return 'INVALID_INPUT'; end if;
 if jsonb_array_length(p_plan->'proposals') not between 1 and 8 then return 'INVALID_INPUT'; end if;
 if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_typeof(p_catalog) is distinct from 'object' or octet_length(p_entries::text)>131072 or octet_length(p_catalog::text)>131072 then return 'INVALID_INPUT'; end if;
 if jsonb_array_length(p_entries)>199 then return 'INVALID_INPUT'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 select u.content,u.intent into source,source_intent from ai_knowledge.conversations c join ai_knowledge.conversation_messages u on u.client_id=c.client_id and u.conversation_id=c.id join ai_knowledge.conversation_messages a on a.client_id=c.client_id and a.conversation_id=c.id and a.seq=u.seq+1 where c.client_id=p_client and c.id=p_conversation and c.actor_user_id=p_actor and c.status='active' and c.mode='auto' and u.id=p_user and u.role='user' and a.role='assistant' and a.billing_request_id=p_answer_billing;
 if source is null or source_intent is distinct from p_plan->>'intent' then return 'SOURCE_NOT_READY'; end if;
 if (select count(*) from ai_billing.requests where client_id=p_client and actor_user_id=p_actor and request_id in(p_answer_billing,p_structure_billing) and status='completed' and cost_status in ('estimated','unavailable'))<>2 or exists(select 1 from ai_knowledge.conversation_messages where billing_request_id=p_structure_billing) then return 'BILLING_NOT_SETTLED'; end if;
 -- Compare exact authorized current metadata and content, including no-target assessments.
 -- This is a draft freshness check, not approval-time locking or a guarantee of semantic identity.
 with p1 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from ai_knowledge.read_approved_entries_v1(p_client,'owner',null,50) r),
 p2 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from (select entry_id from p1 order by entry_id desc limit 1) cursor_row cross join lateral ai_knowledge.read_approved_entries_v1(p_client,'owner',cursor_row.entry_id,50) r where (select count(*) from p1)=50),
 p3 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from (select entry_id from p2 order by entry_id desc limit 1) cursor_row cross join lateral ai_knowledge.read_approved_entries_v1(p_client,'owner',cursor_row.entry_id,50) r where (select count(*) from p2)=50),
 p4 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from (select entry_id from p3 order by entry_id desc limit 1) cursor_row cross join lateral ai_knowledge.read_approved_entries_v1(p_client,'owner',cursor_row.entry_id,50) r where (select count(*) from p3)=50),
 all_pages as (select * from p1 union all select * from p2 union all select * from p3 union all select * from p4)
 select coalesce(jsonb_agg(jsonb_build_object('entryId',entry_id,'revisionNo',revision_no,'title',title,'content',content) order by entry_id),'[]'::jsonb),ai_knowledge.read_learning_catalog_v1(p_client,'owner') into actual_entries,actual_catalog from all_pages;
 if jsonb_array_length(actual_entries)>199 or exists(select 1 from jsonb_array_elements(actual_entries) q(x) where jsonb_typeof(x->'content') is distinct from 'string') then return 'STALE_COMPARISON'; end if;
 if (select 2+coalesce(sum(octet_length('{"entryId":'||(x->'entryId')::text||',"revisionNo":'||(x->'revisionNo')::text||',"title":'||(x->'title')::text||',"content":'||(x->'content')::text||'}')),0)+greatest(count(*)-1,0) from jsonb_array_elements(actual_entries) q(x))>65536 then return 'STALE_COMPARISON'; end if;
 if actual_entries is distinct from p_entries or actual_catalog is distinct from p_catalog then return 'STALE_COMPARISON'; end if;
 for proposal in select value from jsonb_array_elements(p_plan->'proposals') loop
  if jsonb_typeof(proposal) is distinct from 'object' then return 'INVALID_INPUT'; end if;
  if not (proposal ?& array['category_id','new_category_name','base_revision_no','evidence','attributes','facts']) or (select count(*) from jsonb_object_keys(proposal))<>6 or jsonb_typeof(proposal->'evidence') is distinct from 'string' or length(btrim(proposal->>'evidence')) not between 1 and 500 or strpos(source,proposal->>'evidence')=0 or jsonb_typeof(proposal->'attributes') is distinct from 'array' then return 'INVALID_INPUT'; end if;
  if jsonb_array_length(proposal->'attributes')>12 or jsonb_typeof(proposal->'facts') is distinct from 'array' then return 'INVALID_INPUT'; end if;
  if jsonb_array_length(proposal->'facts') not between 1 and 8 then return 'INVALID_INPUT'; end if;
  if ((jsonb_typeof(proposal->'category_id')='string' and proposal->>'category_id' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' and proposal->'new_category_name'='null'::jsonb and jsonb_typeof(proposal->'base_revision_no')='number' and proposal->>'base_revision_no' ~ '^[1-9][0-9]{0,9}$') or (proposal->'category_id'='null'::jsonb and proposal->'base_revision_no'='null'::jsonb and jsonb_typeof(proposal->'new_category_name')='string' and length(btrim(proposal->>'new_category_name')) between 1 and 200)) is distinct from true then return 'INVALID_INPUT'; end if;
  for attr in select value from jsonb_array_elements(proposal->'attributes') loop
   if jsonb_typeof(attr) is distinct from 'object' then return 'INVALID_INPUT'; end if;
   if not (attr ?& array['attribute_id','new_label','data_type','evidence','base_revision_no']) or (select count(*) from jsonb_object_keys(attr))<>5 or jsonb_typeof(attr->'evidence') is distinct from 'string' or length(btrim(attr->>'evidence')) not between 1 and 500 or strpos(source,attr->>'evidence')=0 or jsonb_typeof(attr->'data_type') is distinct from 'string' then return 'INVALID_INPUT'; end if;
   if ((jsonb_typeof(proposal->'category_id')='string' and jsonb_typeof(attr->'attribute_id')='string' and attr->>'attribute_id' ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' and attr->'new_label'='null'::jsonb and jsonb_typeof(attr->'base_revision_no')='number' and attr->>'base_revision_no' ~ '^[1-9][0-9]{0,9}$' and attr->>'data_type' in ('text','number','boolean','date','datetime','enum','json','reference')) or (attr->'attribute_id'='null'::jsonb and attr->'base_revision_no'='null'::jsonb and jsonb_typeof(attr->'new_label')='string' and length(btrim(attr->>'new_label')) between 1 and 200 and attr->>'data_type' in ('text','number','boolean','date','datetime'))) is distinct from true then return 'INVALID_INPUT'; end if;
   if (select count(*) from jsonb_array_elements(proposal->'facts') q(value) where strpos(q.value->>'evidence',attr->>'evidence')>0)<>1 then return 'INVALID_INPUT'; end if;
  end loop;
  for fact in select value from jsonb_array_elements(proposal->'facts') loop
   if jsonb_typeof(fact) is distinct from 'object' then return 'INVALID_INPUT'; end if;
   if not (fact ?& array['evidence','suggested_minimum_role','uncertain','comparison']) or (select count(*) from jsonb_object_keys(fact))<>(case when fact ? 'context' then 5 else 4 end) or jsonb_typeof(fact->'evidence') is distinct from 'string' or jsonb_typeof(fact->'suggested_minimum_role') is distinct from 'string' or jsonb_typeof(fact->'uncertain') is distinct from 'boolean' then return 'INVALID_INPUT'; end if;
   fact_text:=fact->>'evidence'; pos:=strpos(source,fact_text); finish_pos:=pos+char_length(fact_text);
   if char_length(fact_text)>500 or fact_text !~ '[^[:space:]]' or pos=0 or strpos(substr(source,pos+1),fact_text)>0 or cardinality(seen)>=8 or fact_text=any(seen) or exists(select 1 from unnest(span_starts,span_ends) as x(s,e) where pos<x.e and finish_pos>x.s) or fact->>'suggested_minimum_role' not in ('public','staff','admin','owner') or (fact->'uncertain'='true'::jsonb and fact->>'suggested_minimum_role'<>'owner') then return 'INVALID_INPUT'; end if;
   -- Optional for historical v3 plans; new server plans always carry literal context hints.
   if fact ? 'context' then
    fact_context:=fact->'context';
    if jsonb_typeof(fact_context) is distinct from 'object' then return 'INVALID_INPUT'; end if;
    if not (fact_context ?& array['subject','condition','value','unit']) or (select count(*) from jsonb_object_keys(fact_context))<>4 then return 'INVALID_INPUT'; end if;
    foreach context_key in array array['subject','condition','value','unit'] loop
     if fact_context->context_key='null'::jsonb then continue; end if;
     if jsonb_typeof(fact_context->context_key) is distinct from 'string' then return 'INVALID_INPUT'; end if;
     context_part:=fact_context->>context_key;
     if char_length(context_part) not between 1 and 160 or context_part collate "C"<>btrim(context_part,' '||chr(9)||chr(10)||chr(11)||chr(12)||chr(13)||chr(160)||chr(5760)||chr(8192)||chr(8193)||chr(8194)||chr(8195)||chr(8196)||chr(8197)||chr(8198)||chr(8199)||chr(8200)||chr(8201)||chr(8202)||chr(8232)||chr(8233)||chr(8239)||chr(8287)||chr(12288)||chr(65279)) collate "C" or context_part collate "C" ~ '[[:cntrl:]]' or strpos(fact_text collate "C",context_part collate "C")=0 then return 'INVALID_INPUT'; end if;
    end loop;
    if fact_context->'unit'<>'null'::jsonb and fact_context->'value'='null'::jsonb then return 'INVALID_INPUT'; end if;
   end if;
   comparison:=fact->'comparison';
   if jsonb_typeof(comparison) is distinct from 'object' then return 'INVALID_INPUT'; end if;
   if not (comparison ?& array['kind','targets','exactDuplicateIds','normalizedDuplicateIds','snapshotFingerprint']) or (select count(*) from jsonb_object_keys(comparison))<>5 or jsonb_typeof(comparison->'kind') is distinct from 'string' or jsonb_typeof(comparison->'snapshotFingerprint') is distinct from 'string' or comparison->>'snapshotFingerprint' !~ '^[0-9a-f]{64}$' or jsonb_typeof(comparison->'targets') is distinct from 'array' then return 'INVALID_INPUT'; end if;
   if fingerprint is not null and fingerprint is distinct from comparison->>'snapshotFingerprint' then return 'INVALID_INPUT'; end if;
   fingerprint:=comparison->>'snapshotFingerprint'; kind:=comparison->>'kind'; target_count:=jsonb_array_length(comparison->'targets');
   if kind not in ('new','duplicate','update','conflict','uncertain') or target_count>8 or (kind='new' and target_count<>0) or (kind='update' and target_count<>1) or (kind in ('duplicate','conflict') and target_count=0) then return 'INVALID_INPUT'; end if;
   if (select count(distinct x->>'entryId') from jsonb_array_elements(comparison->'targets') q(x))<>target_count then return 'INVALID_INPUT'; end if;
   for target in select value from jsonb_array_elements(comparison->'targets') loop
    if jsonb_typeof(target) is distinct from 'object' then return 'INVALID_INPUT'; end if;
    if not (target ?& array['entryId','baseRevisionNo']) or (select count(*) from jsonb_object_keys(target))<>2 or jsonb_typeof(target->'entryId') is distinct from 'string' or jsonb_typeof(target->'baseRevisionNo') is distinct from 'number' or not exists(select 1 from jsonb_array_elements(actual_entries) q(x) where x->'entryId'=target->'entryId' and x->'revisionNo'=target->'baseRevisionNo') then return 'INVALID_INPUT'; end if;
   end loop;
   foreach hint_key in array array['exactDuplicateIds','normalizedDuplicateIds'] loop
    if jsonb_typeof(comparison->hint_key) is distinct from 'array' then return 'INVALID_INPUT'; end if;
    if jsonb_array_length(comparison->hint_key)>199 or (select count(distinct value) from jsonb_array_elements(comparison->hint_key))<>jsonb_array_length(comparison->hint_key) then return 'INVALID_INPUT'; end if;
    for hint in select value from jsonb_array_elements(comparison->hint_key) loop
     if jsonb_typeof(hint) is distinct from 'string' or not exists(select 1 from jsonb_array_elements(actual_entries) q(x) where x->'entryId'=hint) then return 'INVALID_INPUT'; end if;
    end loop;
   end loop;
   if comparison->'exactDuplicateIds' is distinct from (select coalesce(jsonb_agg(x->'entryId' order by x->>'entryId'),'[]'::jsonb) from jsonb_array_elements(actual_entries) q(x) where (x->>'content') collate "C"=fact_text collate "C") or not ((comparison->'normalizedDuplicateIds') @> (comparison->'exactDuplicateIds')) or (kind in ('new','update') and jsonb_array_length(comparison->'normalizedDuplicateIds')>0) or (kind='duplicate' and jsonb_array_length(comparison->'normalizedDuplicateIds')>0 and not exists(select 1 from jsonb_array_elements(comparison->'targets') q(x) where (comparison->'normalizedDuplicateIds') @> jsonb_build_array(x->'entryId'))) then return 'INVALID_INPUT'; end if;
   seen:=array_append(seen,fact_text);span_starts:=array_append(span_starts,pos);span_ends:=array_append(span_ends,finish_pos);
   snapshot:=jsonb_build_object('format','learning_fact_v3','intent',p_plan->'intent','category',proposal-'facts'-'attributes'-'evidence','fact',fact-'comparison','comparison',comparison,'attributes',(select coalesce(jsonb_agg(q.value order by q.ord),'[]'::jsonb) from jsonb_array_elements(proposal->'attributes') with ordinality q(value,ord) where strpos(fact_text,q.value->>'evidence')>0));
   snapshots:=snapshots||jsonb_build_array(snapshot);
  end loop;
 end loop;
 if exists(select 1 from ai_knowledge.change_requests where id=p_user or structure_billing_request_id=p_structure_billing or source_message_id=p_user) then
  if not exists(select 1 from ai_knowledge.change_requests r where r.id=p_user and r.client_id=p_client and r.conversation_id=p_conversation and r.source_message_id=p_user and r.proposed_by=p_actor and r.structure_billing_request_id=p_structure_billing and r.status='draft' and r.version=1) or (select count(*) from ai_knowledge.change_items where change_request_id=p_user)<>jsonb_array_length(snapshots) then return 'CONFLICT'; end if;
  for snapshot,idx in select value,ord::integer from jsonb_array_elements(snapshots) with ordinality q(value,ord) loop
   item_id:=md5('learning-fact-v3:'||p_user::text||':'||idx::text)::uuid;
   if exists(select 1 from ai_knowledge.change_items i where i.id=item_id and i.client_id=p_client and i.change_request_id=p_user and i.idempotency_key=item_id and i.status='draft' and i.target_type='entry' and i.operation='create' and i.target_id is null and i.base_revision_no is null and i.before_snapshot is null and i.proposed_minimum_role='owner' and i.required_approval_role='owner' and i.proposed_snapshot=snapshot) then matching:=matching+1; end if;
  end loop;
  if matching=jsonb_array_length(snapshots) then return 'ALREADY_SAVED'; end if;
  return 'CONFLICT';
 end if;
 insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,structure_billing_request_id) values(p_user,p_client,p_conversation,p_user,p_actor,'draft',p_structure_billing);
 for snapshot,idx in select value,ord::integer from jsonb_array_elements(snapshots) with ordinality q(value,ord) loop
  item_id:=md5('learning-fact-v3:'||p_user::text||':'||idx::text)::uuid;
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(item_id,p_client,p_user,'entry','create',snapshot,'owner','owner','draft',item_id);
 end loop;
 return 'SAVED';
exception when unique_violation then return 'CONFLICT';
end; $expected_v3$) then raise exception 'STOP: previous v3 body or owner mismatch'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and a.rolname=e and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and f.prosrc=$expected_v5$
declare result text; guard_result text; captured jsonb; item jsonb; preserve boolean:=false;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null then return 'INVALID_INPUT'; end if;
 if current_setting('transaction_isolation') is distinct from 'read committed' then return 'ISOLATION_REQUIRED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||p_client,0));
 begin
  result:=ai_knowledge.record_learning_draft_v3(p_client,p_actor,p_conversation,p_user,p_answer_billing,p_structure_billing,p_plan,p_entries,p_catalog);
  if result is distinct from 'SAVED' then return result; end if;
  guard_result:=ai_knowledge.check_learning_pending_v1(p_client,p_user);
  if guard_result='CLEAR' then return 'SAVED'; end if;
  if guard_result is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: unexpected review guard result'; end if;
  if not exists(select 1 from ai_knowledge.change_requests r where r.id=p_user and r.client_id=p_client and r.conversation_id=p_conversation and r.source_message_id=p_user and r.proposed_by=p_actor and r.structure_billing_request_id=p_structure_billing and r.status='draft' and r.version=1) then raise exception 'STOP: newly staged review request mismatch'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',i.id,'snapshot',i.proposed_snapshot) order by i.id),'[]'::jsonb) into captured from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_user and i.status='draft' and i.target_type='entry' and i.operation='create' and i.target_id is null and i.base_revision_no is null and i.before_snapshot is null and i.proposed_minimum_role='owner' and i.required_approval_role='owner' and i.idempotency_key=i.id and i.proposed_snapshot->>'format'='learning_fact_v3';
  if jsonb_array_length(captured) not between 1 and 8 or octet_length(captured::text)>131072 or (select count(*) from ai_knowledge.change_items where client_id=p_client and change_request_id=p_user)<>jsonb_array_length(captured) then raise exception 'STOP: newly staged review items mismatch'; end if;
  preserve:=true;
  raise exception 'rollback temporary draft before conflict insert' using errcode='P05B6';
 exception when sqlstate 'P05B6' then
  if not preserve then raise; end if;
 end;
 -- PL/pgSQL local variables survive subtransaction rollback; all temporary inserts do not.
 -- Reinsert only validated evidence, same deterministic IDs, same settled billing and owner-only rights.
 insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,structure_billing_request_id) values(p_user,p_client,p_conversation,p_user,p_actor,'conflict',p_structure_billing);
 for item in select value from jsonb_array_elements(captured) loop
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values((item->>'id')::uuid,p_client,p_user,'entry','create',item->'snapshot','owner','owner','conflict',(item->>'id')::uuid);
 end loop;
 return 'REVIEW_REQUIRED';
end; $expected_v5$) then raise exception 'STOP: previous v5 body or owner mismatch'; end if;
 -- Existing conversations may remain. No rewrite or backfill of historical intent.
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.conversation_messages in access exclusive mode;
 if not exists(select 1 from pg_constraint q where q.conrelid='ai_knowledge.conversation_messages'::regclass and q.conname='conversation_message_intent_check' and q.contype='c' and q.convalidated and lower(regexp_replace(pg_get_expr(q.conbin,q.conrelid),'[[:space:]()]','','g'))=$expected_check$role='user'::textandintentisnotnullandintent=anyarray['general'::text,'question'::text,'learning'::text,'mixed'::text,'uncertain'::text,'unclassified'::text]orrole='assistant'::textandintentisnull$expected_check$) or exists(select 1 from ai_knowledge.conversation_messages where intent='review_overflow') then raise exception 'STOP: existing intent constraint or state mismatch'; end if;
end; $$;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; p regprocedure:='ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)'::regprocedure;
begin
 if (select count(*) from pg_roles where rolname in(e,w) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=w or not rolcanlogin))<>2 or exists(select 1 from pg_auth_members a join pg_roles r on r.oid=a.member where r.rolname in(e,w)) or exists(select 1 from pg_roles r where r.rolname in(e,w) and has_schema_privilege(r.oid,'ai_knowledge','CREATE')) then raise exception 'STOP: unsafe conversation roles'; end if;
 if not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=p and f.prosecdef and f.provolatile='v' and r.rolname=e and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x)))) or not has_function_privilege(w,p,'EXECUTE') or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid=p and a.privilege_type='EXECUTE' and a.grantee<>f.proowner and a.grantee<>(select oid from pg_roles where rolname=w)) or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_match_exec',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and has_function_privilege(r.oid,p,'EXECUTE')) then raise exception 'STOP: completed turn ACL'; end if;
 if not exists(select 1 from pg_class where oid='ai_knowledge.conversation_messages'::regclass and relrowsecurity) or not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.conversation_messages_billing_once_idx') and indisvalid and indisready and indisunique) or has_schema_privilege(w,'ai_billing','USAGE,CREATE') or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (has_table_privilege(w,a.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,a.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: conversation storage boundary'; end if;
end; $$;
alter table ai_knowledge.conversation_messages drop constraint conversation_message_intent_check;
alter table ai_knowledge.conversation_messages add constraint conversation_message_intent_check check((role='user' and intent is not null and intent in ('general','question','learning','mixed','uncertain','unclassified','review_overflow')) or (role='assistant' and intent is null));
create or replace function ai_knowledge.record_completed_turn_v1(p_client text,p_actor uuid,p_conversation uuid,p_user uuid,p_assistant uuid,p_input text,p_output text,p_intent text,p_billing uuid) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare n bigint;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null or p_assistant is null or p_user=p_assistant or p_billing is null or p_input is null or p_input !~ '[^[:space:]]' or length(p_input)>4000 or octet_length(p_input)>16000 or p_output is null or p_output !~ '[^[:space:]]' or octet_length(p_output)>65536 or p_intent is null or p_intent not in ('general','question','learning','mixed','uncertain','unclassified','review_overflow') then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from ai_billing.requests where request_id=p_billing and client_id=p_client and actor_user_id=p_actor and status='completed' and cost_status in ('estimated','unavailable')) then return 'BILLING_NOT_SETTLED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 if exists(select 1 from ai_knowledge.conversations where id=p_conversation and (actor_user_id<>p_actor or client_id<>p_client or status<>'active' or mode<>'auto')) then return 'ACCESS_DENIED'; end if;
 if exists(select 1 from ai_knowledge.conversation_messages where id in (p_user,p_assistant) or billing_request_id=p_billing) then
  if exists(select 1 from ai_knowledge.conversations c join ai_knowledge.conversation_messages u on u.client_id=c.client_id and u.conversation_id=c.id join ai_knowledge.conversation_messages a on a.client_id=c.client_id and a.conversation_id=c.id and a.seq=u.seq+1 where c.id=p_conversation and c.client_id=p_client and c.actor_user_id=p_actor and u.id=p_user and u.role='user' and u.content=p_input and u.intent=p_intent and u.billing_request_id is null and a.id=p_assistant and a.role='assistant' and a.content=p_output and a.billing_request_id=p_billing) then return 'ALREADY_SAVED'; end if;
  return 'CONFLICT';
 end if;
 if not exists(select 1 from ai_knowledge.conversations where id=p_conversation and client_id=p_client) then insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(p_conversation,p_client,p_actor,'auto'); end if;
 select coalesce(max(seq),0) into n from ai_knowledge.conversation_messages where client_id=p_client and conversation_id=p_conversation;
 if n>9223372036854775805 then raise exception 'Conversation sequence exhausted'; end if;
 insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,billing_request_id,intent) values(p_user,p_client,p_conversation,n+1,'user',p_input,null,p_intent),(p_assistant,p_client,p_conversation,n+2,'assistant',p_output,p_billing,null);
 update ai_knowledge.conversations set updated_at=clock_timestamp() where client_id=p_client and id=p_conversation;
 return 'SAVED';
exception when unique_violation then return 'CONFLICT';
end; $$;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; p regprocedure:='ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)'::regprocedure;
begin
 if (select count(*) from pg_roles where rolname in(e,w) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=w or not rolcanlogin))<>2 or exists(select 1 from pg_auth_members a join pg_roles r on r.oid=a.member where r.rolname in(e,w)) or exists(select 1 from pg_roles r where r.rolname in(e,w) and has_schema_privilege(r.oid,'ai_knowledge','CREATE')) then raise exception 'STOP: unsafe conversation roles'; end if;
 if not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=p and f.prosecdef and f.provolatile='v' and r.rolname=e and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x)))) or not has_function_privilege(w,p,'EXECUTE') or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid=p and a.privilege_type='EXECUTE' and a.grantee<>f.proowner and a.grantee<>(select oid from pg_roles where rolname=w)) or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_match_exec',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and has_function_privilege(r.oid,p,'EXECUTE')) then raise exception 'STOP: completed turn ACL'; end if;
 if not exists(select 1 from pg_class where oid='ai_knowledge.conversation_messages'::regclass and relrowsecurity) or not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.conversation_messages_billing_once_idx') and indisvalid and indisready and indisunique) or has_schema_privilege(w,'ai_billing','USAGE,CREATE') or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (has_table_privilege(w,a.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,a.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: conversation storage boundary'; end if;
end; $$;
-- All probes run with a fresh synthetic conversation and existing UNUSED settled billing.
-- No billing/learning mutation; the positive fixture is rolled back inside this transaction.
do $$
declare c constant text:='__CLIENT_ID__'; actor uuid; bill uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); dummy uuid:=gen_random_uuid(); before_rows jsonb; after_rows jsonb; result_code text; input_text text:='검토 전 원본 입력'; output_text text:='verification output';
begin
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_knowledge.approval_events)) into before_rows;
 result_code:=ai_knowledge.record_completed_turn_v1(c||'_other',dummy,cv,u,msg,input_text,output_text,'review_overflow',dummy);
 if result_code is distinct from 'INVALID_INPUT' then raise exception 'STOP: overflow review input/tenant/billing guard: tenant (%)',result_code; end if;
 result_code:=ai_knowledge.record_completed_turn_v1(c,dummy,cv,u,msg,input_text,output_text,'review_overflow',dummy);
 if result_code is distinct from 'BILLING_NOT_SETTLED' then raise exception 'STOP: overflow review input/tenant/billing guard: billing (%)',result_code; end if;
 result_code:=ai_knowledge.record_completed_turn_v1(c,dummy,cv,u,msg,input_text,output_text,'review_overflow_invalid',dummy);
 if result_code is distinct from 'INVALID_INPUT' then raise exception 'STOP: overflow review input/tenant/billing guard: invalid intent (%)',result_code; end if;
 select b.actor_user_id,b.request_id into actor,bill from ai_billing.requests b where b.client_id=c and b.status='completed' and b.cost_status in ('estimated','unavailable') and b.actor_user_id is not null and not exists(select 1 from ai_knowledge.conversation_messages z where z.billing_request_id=b.request_id) and not exists(select 1 from ai_knowledge.change_requests z where z.structure_billing_request_id=b.request_id) order by b.request_id limit 1;
 if bill is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: unused settled billing row missing; review'; end if;
 if bill is not null then
  begin
   -- Do not combine a volatile write and its readback in one SQL expression.
   result_code:=ai_knowledge.record_completed_turn_v1(c,actor,cv,u,msg,input_text,output_text,'unclassified',bill);
   if result_code is distinct from 'SAVED' then raise exception 'STOP: legacy conversation save result (%)',result_code; end if;
   if (select count(*) from ai_knowledge.conversation_messages where client_id=c and conversation_id=cv)<>2 or not exists(select 1 from ai_knowledge.conversation_messages where client_id=c and conversation_id=cv and id=u and seq=1 and role='user' and intent='unclassified' and content=input_text and billing_request_id is null) or not exists(select 1 from ai_knowledge.conversation_messages where client_id=c and conversation_id=cv and id=msg and seq=2 and role='assistant' and intent is null and billing_request_id=bill and content=output_text) then raise exception 'STOP: legacy conversation readback'; end if;
   raise exception 'intentional legacy conversation rollback' using errcode='P05F9';
  exception when sqlstate 'P05F9' then null;
  end;
  begin
   if exists(select 1 from ai_knowledge.conversations where id=cv) or exists(select 1 from ai_knowledge.conversation_messages where id in(u,msg) or billing_request_id=bill) then raise exception 'STOP: legacy fixture rollback incomplete'; end if;
   result_code:=ai_knowledge.record_completed_turn_v1(c,actor,cv,u,msg,input_text,output_text,'review_overflow',bill);
   if result_code is distinct from 'SAVED' then raise exception 'STOP: review message save result (%)',result_code; end if;
   if (select count(*) from ai_knowledge.conversation_messages where client_id=c and conversation_id=cv)<>2 or not exists(select 1 from ai_knowledge.conversations where id=cv and client_id=c and actor_user_id=actor and mode='auto' and status='active') or not exists(select 1 from ai_knowledge.conversation_messages where client_id=c and conversation_id=cv and id=u and seq=1 and role='user' and intent='review_overflow' and billing_request_id is null and content=input_text) or not exists(select 1 from ai_knowledge.conversation_messages where client_id=c and conversation_id=cv and id=msg and seq=2 and role='assistant' and intent is null and billing_request_id=bill and content=output_text) then raise exception 'STOP: review message linkage'; end if;
   result_code:=ai_knowledge.record_completed_turn_v1(c,actor,cv,u,msg,input_text,output_text,'review_overflow',bill);
   if result_code is distinct from 'ALREADY_SAVED' then raise exception 'STOP: review replay/actor/billing guard: exact replay (%)',result_code; end if;
   result_code:=ai_knowledge.record_completed_turn_v1(c,actor,cv,u,msg,input_text,output_text,'unclassified',bill);
   if result_code is distinct from 'CONFLICT' then raise exception 'STOP: review replay/actor/billing guard: intent change (%)',result_code; end if;
   result_code:=ai_knowledge.record_completed_turn_v1(c,actor,cv,u,msg,input_text||' changed',output_text,'review_overflow',bill);
   if result_code is distinct from 'CONFLICT' then raise exception 'STOP: review replay/actor/billing guard: content change (%)',result_code; end if;
   result_code:=ai_knowledge.record_completed_turn_v1(c,dummy,cv,u,msg,input_text,output_text,'review_overflow',bill);
   if result_code is distinct from 'BILLING_NOT_SETTLED' then raise exception 'STOP: review replay/actor/billing guard: actor mismatch (%)',result_code; end if;
   result_code:=ai_knowledge.record_completed_turn_v1(c,actor,gen_random_uuid(),gen_random_uuid(),gen_random_uuid(),input_text,output_text,'review_overflow',bill);
   if result_code is distinct from 'CONFLICT' then raise exception 'STOP: review replay/actor/billing guard: billing reuse (%)',result_code; end if;
   -- A review marker is never a learning/mixed classified source and is not an allowed plan intent.
   result_code:=ai_knowledge.record_learning_draft_v5(c,actor,cv,u,bill,dummy,'{"intent":"learning","proposals":[{}]}'::jsonb,'[]'::jsonb,'{}'::jsonb);
   if result_code is distinct from 'SOURCE_NOT_READY' then raise exception 'STOP: review marker accepted as draft source: source intent (%)',result_code; end if;
   result_code:=ai_knowledge.record_learning_draft_v5(c,actor,cv,u,bill,dummy,'{"intent":"review_overflow","proposals":[{}]}'::jsonb,'[]'::jsonb,'{}'::jsonb);
   if result_code is distinct from 'INVALID_INPUT' then raise exception 'STOP: review marker accepted as draft source: plan intent (%)',result_code; end if;
   if exists(select 1 from ai_knowledge.change_requests where source_message_id=u or id=u) or exists(select 1 from ai_knowledge.change_items where change_request_id=u) then raise exception 'STOP: unexpected learning proposal'; end if;
   begin
    update ai_knowledge.conversation_messages set intent='review_overflow' where id=msg and client_id=c;
    raise exception 'STOP: assistant marker allowed';
   exception when check_violation then null;
   end;
   begin
    update ai_knowledge.conversation_messages set intent=null where id=u and client_id=c;
    raise exception 'STOP: missing user intent allowed';
   exception when check_violation then null;
   end;
   raise exception 'intentional overflow review fixture rollback' using errcode='P05FA';
  exception when sqlstate 'P05FA' then null;
  end;
 else
  raise notice 'Fresh install: billing-backed overflow review probe deferred';
 end if;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_knowledge.approval_events)) into after_rows;
 if before_rows is distinct from after_rows or exists(select 1 from ai_knowledge.conversation_messages where intent='review_overflow') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent fixture or isolation changed'; end if;
end; $$;

commit;
select '__CLIENT_ID__' as client_id,'STEP 05F-3C-3A SQL PASS' as result,(select count(*) from ai_knowledge.conversation_messages where intent='review_overflow') as overflow_review_messages,1 as verified_review_storage;
