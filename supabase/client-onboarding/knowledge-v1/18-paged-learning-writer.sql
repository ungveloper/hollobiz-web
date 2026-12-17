-- STEP 05F-3C-2A | __CLIENT_ID__ | extend private complete comparison revalidation only.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; m text:=c||'_match_exec'; w text:=c||'_conv_write'; k text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read';
begin
 if current_setting('server_encoding')<>'UTF8' or current_setting('transaction_isolation')<>'read committed' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.category_revisions) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.knowledge_revisions) or exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) then raise exception 'STOP: existing learning data requires migration review'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and a.rolname=e and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and f.prosrc=$expected_v3$
declare source text; source_intent text; proposal jsonb; attr jsonb; fact jsonb; snapshot jsonb; snapshots jsonb:='[]'::jsonb; seen text[]:=array[]::text[]; span_starts integer[]:=array[]::integer[]; span_ends integer[]:=array[]::integer[]; pos integer; finish_pos integer; idx integer; item_id uuid; matching integer:=0; fact_text text; comparison jsonb; target jsonb; kind text; target_count integer; actual_entries jsonb; actual_catalog jsonb; fingerprint text; hint jsonb; hint_key text; fact_context jsonb; context_key text; context_part text;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null or p_answer_billing is null or p_structure_billing is null or p_answer_billing=p_structure_billing or jsonb_typeof(p_plan) is distinct from 'object' or octet_length(p_plan::text)>65536 then return 'INVALID_INPUT'; end if;
 if not (p_plan ?& array['intent','proposals']) or (select count(*) from jsonb_object_keys(p_plan))<>2 or p_plan->>'intent' is null or p_plan->>'intent' not in ('learning','mixed') or jsonb_typeof(p_plan->'proposals') is distinct from 'array' then return 'INVALID_INPUT'; end if;
 if jsonb_array_length(p_plan->'proposals') not between 1 and 8 then return 'INVALID_INPUT'; end if;
 if jsonb_typeof(p_entries) is distinct from 'array' or jsonb_typeof(p_catalog) is distinct from 'object' or octet_length(p_entries::text)>131072 or octet_length(p_catalog::text)>131072 then return 'INVALID_INPUT'; end if;
 if jsonb_array_length(p_entries)>49 then return 'INVALID_INPUT'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 select u.content,u.intent into source,source_intent from ai_knowledge.conversations c join ai_knowledge.conversation_messages u on u.client_id=c.client_id and u.conversation_id=c.id join ai_knowledge.conversation_messages a on a.client_id=c.client_id and a.conversation_id=c.id and a.seq=u.seq+1 where c.client_id=p_client and c.id=p_conversation and c.actor_user_id=p_actor and c.status='active' and c.mode='auto' and u.id=p_user and u.role='user' and a.role='assistant' and a.billing_request_id=p_answer_billing;
 if source is null or source_intent is distinct from p_plan->>'intent' then return 'SOURCE_NOT_READY'; end if;
 if (select count(*) from ai_billing.requests where client_id=p_client and actor_user_id=p_actor and request_id in(p_answer_billing,p_structure_billing) and status='completed' and cost_status in ('estimated','unavailable'))<>2 or exists(select 1 from ai_knowledge.conversation_messages where billing_request_id=p_structure_billing) then return 'BILLING_NOT_SETTLED'; end if;
 -- Compare exact authorized current metadata and content, including no-target assessments.
 -- This is a draft freshness check, not approval-time locking or a guarantee of semantic identity.
 select coalesce(jsonb_agg(jsonb_build_object('entryId',entry_id,'revisionNo',revision_no,'title',title,'content',case when octet_length(content)<=65536 then content else null end) order by entry_id),'[]'::jsonb),ai_knowledge.read_learning_catalog_v1(p_client,'owner') into actual_entries,actual_catalog from ai_knowledge.read_approved_entries_v1(p_client,'owner',null,50);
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
    if jsonb_array_length(comparison->hint_key)>49 or (select count(distinct value) from jsonb_array_elements(comparison->hint_key))<>jsonb_array_length(comparison->hint_key) then return 'INVALID_INPUT'; end if;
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
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.check_learning_pending_v1(text,uuid)') and a.rolname=m and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and f.prosrc=$expected_guard$
declare item record; target jsonb; identity_result jsonb; checked integer:=0; own_keys text[]; other_keys text[]; scanned integer;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_request is null then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from ai_knowledge.change_requests r where r.client_id=p_client and r.id=p_request and r.status='draft') then return 'PENDING_REVIEW_REQUIRED'; end if;
 -- Unknown legacy/open shapes cannot be treated as absence of a competing request.
 if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and ((i.proposed_snapshot->>'format'='learning_fact_v3' and jsonb_typeof(i.proposed_snapshot#>'{comparison,targets}')='array' and i.proposed_snapshot#>>'{comparison,kind}' in ('new','duplicate','update','conflict','uncertain')) is not true)) then return 'PENDING_REVIEW_REQUIRED'; end if;
 for item in select i.id,i.proposed_snapshot from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_request and i.status='draft' and i.target_type='entry' loop
  -- Explicit model uncertainty is not proof of a conflict; preserve the request for review.
  if (item.proposed_snapshot#>'{fact,context}') is not null and (item.proposed_snapshot#>>'{comparison,kind}' in ('conflict','uncertain') or item.proposed_snapshot#>'{fact,uncertain}'='true'::jsonb) then return 'PENDING_REVIEW_REQUIRED'; end if;
  checked:=checked+1;
  if checked>8 then return 'PENDING_REVIEW_REQUIRED'; end if;
  identity_result:=ai_knowledge.find_learning_identity_v1(p_client,item.proposed_snapshot#>>'{fact,evidence}');
  if identity_result->>'status' is distinct from 'ok' then return 'PENDING_REVIEW_REQUIRED'; end if;
  -- Self must appear exactly once. A different pending ID is a conservative review stop,
  -- not a declaration of semantic equality. Includes other items in this request.
  if jsonb_array_length(identity_result->'pending') is distinct from 1 or not exists(select 1 from jsonb_array_elements(identity_result->'pending') q(x) where x->>'itemId'=item.id::text and x->>'requestId'=p_request::text and x->'exact'='true'::jsonb) then return 'PENDING_REVIEW_REQUIRED'; end if;
  if item.proposed_snapshot#>>'{comparison,kind}' in ('new','update') and jsonb_array_length(identity_result->'approved')>0 then return 'PENDING_REVIEW_REQUIRED'; end if;
  if jsonb_array_length(item.proposed_snapshot#>'{comparison,targets}')>8 then return 'PENDING_REVIEW_REQUIRED'; end if;
  for target in select value from jsonb_array_elements(item.proposed_snapshot#>'{comparison,targets}') loop
   if jsonb_typeof(target) is distinct from 'object' or jsonb_typeof(target->'entryId') is distinct from 'string' or target->>'entryId' !~ '^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$' then return 'PENDING_REVIEW_REQUIRED'; end if;
   if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.id<>item.id and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format'='learning_fact_v3' and ((i.proposed_snapshot#>'{comparison,targets}') @> jsonb_build_array(jsonb_build_object('entryId',target->>'entryId')))) then return 'PENDING_REVIEW_REQUIRED'; end if;
  end loop;
 end loop;
 if checked not between 1 and 8 then return 'PENDING_REVIEW_REQUIRED'; end if;
 -- Compare broad proposed category/attribute scopes across requests only, never semantic identity. Same-request exact/target checks above remain.
 if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format'='learning_fact_v3' and ai_knowledge.learning_scope_keys_v1(i.proposed_snapshot) is null) then return 'PENDING_REVIEW_REQUIRED'; end if;
 for item in select i.id,i.proposed_snapshot from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_request and i.status='draft' and i.target_type='entry' loop
  own_keys:=ai_knowledge.learning_scope_keys_v1(item.proposed_snapshot);
  if own_keys is null then return 'PENDING_REVIEW_REQUIRED'; end if;
  scanned:=0;
  for other_keys in select ai_knowledge.learning_scope_keys_v1(i.proposed_snapshot) from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.change_request_id<>p_request and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format'='learning_fact_v3' and ai_knowledge.learning_scope_keys_v1(i.proposed_snapshot) collate "C" && array[own_keys[1]] collate "C" limit 201 loop
   scanned:=scanned+1;
   if scanned>200 or other_keys is null then return 'PENDING_REVIEW_REQUIRED'; end if;
   -- No attribute is unknown scope, not an assertion of independence. Same attribute is a review stop even when conditions/values differ.
   if cardinality(own_keys)=1 or cardinality(other_keys)=1 or own_keys[2:cardinality(own_keys)] collate "C" && other_keys[2:cardinality(other_keys)] collate "C" then return 'PENDING_REVIEW_REQUIRED'; end if;
  end loop;
 end loop;
 return 'CLEAR';
end; $expected_guard$) then raise exception 'STOP: previous guard body or owner mismatch'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)') and a.rolname=k and f.prosecdef and f.provolatile='s' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and f.prosrc=$expected_read$
 with recursive allowed_categories(id,depth) as (
  select c.id,1 from ai_knowledge.categories c join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where p_client_id='__CLIENT_ID__' and p_role in ('public','staff','admin','owner') and c.client_id=p_client_id and c.parent_id is null and c.status='active' and cr.approved_at is not null
    and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
  union all
  select c.id,a.depth+1 from allowed_categories a join ai_knowledge.categories c on c.parent_id=a.id and c.client_id=p_client_id
  join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where a.depth<128 and c.status='active' and cr.approved_at is not null
    and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 )
 select k.id,kr.revision_no,kr.title,kr.content from allowed_categories a join ai_knowledge.knowledge_entries k on k.category_id=a.id and k.client_id=p_client_id
 join ai_knowledge.knowledge_revisions kr on kr.client_id=k.client_id and kr.entry_id=k.id and kr.revision_no=k.current_revision_no
 where k.status='active' and kr.approved_at is not null and (p_after is null or k.id>p_after)
  and array_position(array['public','staff','admin','owner'],kr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 order by k.id limit case when p_limit between 1 and 50 then p_limit else 0 end;
$expected_read$) then raise exception 'STOP: previous read body or owner mismatch'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.read_learning_catalog_v1(text,text)') and a.rolname=k and f.prosecdef and f.provolatile='s' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and f.prosrc=$expected_catalog$
 with recursive allowed(id,parent_id,key,name,revision_no,depth) as (
  select c.id,c.parent_id,c.key,v.name,v.revision_no,1 from ai_knowledge.categories c join ai_knowledge.category_revisions v on v.client_id=c.client_id and v.category_id=c.id and v.revision_no=c.current_revision_no
  where p_client_id='__CLIENT_ID__' and p_role in ('public','staff','admin','owner') and c.client_id=p_client_id and c.parent_id is null and c.status='active' and v.approved_at is not null and array_position(array['public','staff','admin','owner'],v.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
  union all
  select c.id,c.parent_id,c.key,v.name,v.revision_no,a.depth+1 from allowed a join ai_knowledge.categories c on c.client_id=p_client_id and c.parent_id=a.id join ai_knowledge.category_revisions v on v.client_id=c.client_id and v.category_id=c.id and v.revision_no=c.current_revision_no
  where a.depth<128 and c.status='active' and v.approved_at is not null and array_position(array['public','staff','admin','owner'],v.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 ), cats as (select id,parent_id,key,name,revision_no from allowed limit 51), attrs as (
  select d.id,d.category_id,d.key,v.label,v.data_type,v.revision_no from cats c join ai_knowledge.attribute_definitions d on d.client_id=p_client_id and d.category_id=c.id join ai_knowledge.attribute_revisions v on v.client_id=d.client_id and v.attribute_id=d.id and v.revision_no=d.current_revision_no
  where d.status='active' and v.approved_at is not null and array_position(array['public','staff','admin','owner'],v.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role) limit 201
 ) select case when p_client_id='__CLIENT_ID__' and p_role in ('public','staff','admin','owner') and (select count(*) from cats)<=50 and (select count(*) from attrs)<=200 and not exists(select 1 from allowed where depth=128) then jsonb_build_object('categories',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from cats c),'[]'::jsonb),'attributes',coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from attrs a),'[]'::jsonb)) else null end;
$expected_catalog$) then raise exception 'STOP: previous catalog body or owner mismatch'; end if;
 if (select count(*) from pg_roles where rolname in(e,m,w,k,r) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname in(w,r) or not rolcanlogin))<>5 or exists(select 1 from pg_auth_members a join pg_roles u on u.oid=a.member where u.rolname in(e,m,w,k,r)) or exists(select 1 from pg_roles u where u.rolname in(e,m,w,k,r) and has_schema_privilege(u.oid,'ai_knowledge','CREATE')) then raise exception 'STOP: unsafe roles'; end if;
 if to_regprocedure('ai_knowledge.read_answer_candidates_v1(text,text,uuid[])') is null then raise exception 'STOP: step 05F-3A required'; end if;
end; $$;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; m text:=c||'_match_exec'; w text:=c||'_conv_write'; p regprocedure:='ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure; g regprocedure:='ai_knowledge.check_learning_pending_v1(text,uuid)'::regprocedure; v regprocedure:='ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure;
begin
 if (select count(*) from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid in(p,g,v) and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and ((f.oid in(p,v) and r.rolname=e) or (f.oid=g and r.rolname=m)))<>3 or not has_function_privilege(w,v,'EXECUTE') or has_function_privilege(w,p,'EXECUTE') or has_function_privilege(w,g,'EXECUTE') or not has_function_privilege(e,g,'EXECUTE') or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid in(p,g,v) and a.privilege_type='EXECUTE' and a.grantee<>f.proowner and not (f.oid=v and a.grantee=(select oid from pg_roles where rolname=w)) and not (f.oid=g and a.grantee=(select oid from pg_roles where rolname=e))) or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_function_privilege(r.oid,p,'EXECUTE') or has_function_privilege(r.oid,g,'EXECUTE') or has_function_privilege(r.oid,v,'EXECUTE'))) then raise exception 'STOP: paged learning ACL'; end if;
 if not has_function_privilege(e,'ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)','EXECUTE') or not has_function_privilege(e,'ai_knowledge.read_learning_catalog_v1(text,text)','EXECUTE') or has_function_privilege(w,'ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)','EXECUTE') or has_function_privilege(w,'ai_knowledge.read_learning_catalog_v1(text,text)','EXECUTE') then raise exception 'STOP: reader ACL'; end if;
end; $$;
create or replace function ai_knowledge.record_learning_draft_v3(p_client text,p_actor uuid,p_conversation uuid,p_user uuid,p_answer_billing uuid,p_structure_billing uuid,p_plan jsonb,p_entries jsonb,p_catalog jsonb) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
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
end; $$;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; m text:=c||'_match_exec'; w text:=c||'_conv_write'; p regprocedure:='ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure; g regprocedure:='ai_knowledge.check_learning_pending_v1(text,uuid)'::regprocedure; v regprocedure:='ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure;
begin
 if (select count(*) from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid in(p,g,v) and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and ((f.oid in(p,v) and r.rolname=e) or (f.oid=g and r.rolname=m)))<>3 or not has_function_privilege(w,v,'EXECUTE') or has_function_privilege(w,p,'EXECUTE') or has_function_privilege(w,g,'EXECUTE') or not has_function_privilege(e,g,'EXECUTE') or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid in(p,g,v) and a.privilege_type='EXECUTE' and a.grantee<>f.proowner and not (f.oid=v and a.grantee=(select oid from pg_roles where rolname=w)) and not (f.oid=g and a.grantee=(select oid from pg_roles where rolname=e))) or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_function_privilege(r.oid,p,'EXECUTE') or has_function_privilege(r.oid,g,'EXECUTE') or has_function_privilege(r.oid,v,'EXECUTE'))) then raise exception 'STOP: paged learning ACL'; end if;
 if not has_function_privilege(e,'ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)','EXECUTE') or not has_function_privilege(e,'ai_knowledge.read_learning_catalog_v1(text,text)','EXECUTE') or has_function_privilege(w,'ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)','EXECUTE') or has_function_privilege(w,'ai_knowledge.read_learning_catalog_v1(text,text)','EXECUTE') then raise exception 'STOP: reader ACL'; end if;
end; $$;
-- Positive billing-backed probes reuse only existing settled unused requests and roll back all fixtures.
do $$
declare c constant text:='__CLIENT_ID__'; cat uuid:=gen_random_uuid(); a uuid; b uuid; b2 uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); fixture_actor uuid:=gen_random_uuid(); k uuid; target uuid:='00000000-0000-4000-8000-000000000199'; extra uuid:='00000000-0000-4000-8000-000000000200'; i integer; entries jsonb; catalog jsonb; plan jsonb; comparison jsonb; result text; before_rows jsonb; after_rows jsonb; fact_text text:='평일 외래 진료 오전 9시';
begin
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_knowledge.approval_events)) into before_rows;
 select x.actor_user_id,x.request_id,y.request_id into a,b,b2 from ai_billing.requests x join ai_billing.requests y on y.client_id=x.client_id and y.actor_user_id=x.actor_user_id and y.request_id<>x.request_id where x.client_id=c and x.status='completed' and y.status='completed' and x.cost_status in ('estimated','unavailable') and y.cost_status in ('estimated','unavailable') and not exists(select 1 from ai_knowledge.conversation_messages z where z.billing_request_id in(x.request_id,y.request_id)) and not exists(select 1 from ai_knowledge.change_requests z where z.structure_billing_request_id in(x.request_id,y.request_id)) limit 1;
 if b is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: unused settled billing pair missing; review'; end if;
 begin
  insert into ai_knowledge.categories(id,client_id,key,parent_id) values(cat,c,'verify_paged_learning',null);
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,cat,1,'Paged verification','owner',fixture_actor,now());
  update ai_knowledge.categories set status='active',current_revision_no=1 where id=cat;
  for i in 1..199 loop
   k:=('00000000-0000-4000-8000-'||lpad(i::text,12,'0'))::uuid;
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(k,c,cat);
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,1,'검증',case when k=target then fact_text else '기타 안내 '||i::text end,'owner',fixture_actor,now());
   update ai_knowledge.knowledge_entries set status='active',current_revision_no=1 where id=k;
  end loop;
   with p1 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from ai_knowledge.read_approved_entries_v1(c,'owner',null,50) r),
 p2 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from (select entry_id from p1 order by entry_id desc limit 1) cursor_row cross join lateral ai_knowledge.read_approved_entries_v1(c,'owner',cursor_row.entry_id,50) r where (select count(*) from p1)=50),
 p3 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from (select entry_id from p2 order by entry_id desc limit 1) cursor_row cross join lateral ai_knowledge.read_approved_entries_v1(c,'owner',cursor_row.entry_id,50) r where (select count(*) from p2)=50),
 p4 as materialized (select r.entry_id,r.revision_no,r.title,case when octet_length(r.content)<=65536 then r.content else null end as content from (select entry_id from p3 order by entry_id desc limit 1) cursor_row cross join lateral ai_knowledge.read_approved_entries_v1(c,'owner',cursor_row.entry_id,50) r where (select count(*) from p3)=50),
 all_pages as (select * from p1 union all select * from p2 union all select * from p3 union all select * from p4)
 select coalesce(jsonb_agg(jsonb_build_object('entryId',entry_id,'revisionNo',revision_no,'title',title,'content',content) order by entry_id),'[]'::jsonb),ai_knowledge.read_learning_catalog_v1(c,'owner') into entries,catalog from all_pages;
  if jsonb_array_length(entries)<>199 or entries#>>'{198,entryId}' is distinct from target::text or entries#>>'{198,content}' is distinct from fact_text or (select count(*) from ai_knowledge.read_approved_entries_v1(c,'owner',null,50))<>50 or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,'owner',null,50) where entry_id=target) then raise exception 'STOP: page fixture'; end if;
  comparison:=jsonb_build_object('kind','duplicate','targets',jsonb_build_array(jsonb_build_object('entryId',target,'baseRevisionNo',1)),'exactDuplicateIds',jsonb_build_array(target),'normalizedDuplicateIds',jsonb_build_array(target),'snapshotFingerprint',repeat('a',64));
  plan:=jsonb_build_object('intent','learning','proposals',jsonb_build_array(jsonb_build_object('category_id',cat,'new_category_name',null,'base_revision_no',1,'evidence',fact_text,'attributes','[]'::jsonb,'facts',jsonb_build_array(jsonb_build_object('evidence',fact_text,'suggested_minimum_role','owner','uncertain',false,'comparison',comparison,'context','{"subject":"외래 진료","condition":"평일","value":"오전 9시","unit":"시"}'::jsonb)))));
  if b is not null then
   if ai_knowledge.record_completed_turn_v1(c,a,cv,u,msg,fact_text,'verification output','learning',b) is distinct from 'SAVED' then raise exception 'STOP: page source fixture'; end if;
   if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries-198,catalog) is distinct from 'STALE_COMPARISON' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,jsonb_set(entries,'{198,revisionNo}','2'),catalog) is distinct from 'STALE_COMPARISON' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,'{"categories":[],"attributes":[]}'::jsonb) is distinct from 'STALE_COMPARISON' then raise exception 'STOP: incomplete/stale paged snapshot'; end if;
   if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,comparison,targets,0,baseRevisionNo}','2'),entries,catalog) is distinct from 'INVALID_INPUT' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,comparison,exactDuplicateIds}','[]'),entries,catalog) is distinct from 'INVALID_INPUT' then raise exception 'STOP: late target or exact hint accepted'; end if;
   begin
    insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(extra,c,cat);
    insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,extra,1,'검증','lookahead','owner',fixture_actor,now());
    update ai_knowledge.knowledge_entries set status='active',current_revision_no=1 where id=extra;
    if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog) is distinct from 'STALE_COMPARISON' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries||jsonb_build_array(jsonb_build_object('entryId',extra,'revisionNo',1,'title','검증','content','lookahead')),catalog) is distinct from 'INVALID_INPUT' then raise exception 'STOP: 200-row overflow accepted'; end if;
    raise exception 'intentional overflow rollback' using errcode='P05F5';
   exception when sqlstate 'P05F5' then null;
   end;
   begin
    insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,target,2,'검증',repeat('x',65000),'owner',fixture_actor,now());
    update ai_knowledge.knowledge_entries set current_revision_no=2 where id=target;
    if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,jsonb_set(jsonb_set(entries,'{198,revisionNo}','2'),'{198,content}',to_jsonb(repeat('x',65000))),catalog) is distinct from 'STALE_COMPARISON' then raise exception 'STOP: compact byte overflow accepted'; end if;
    raise exception 'intentional byte rollback' using errcode='P05F6';
   exception when sqlstate 'P05F6' then null;
   end;
   if exists(select 1 from ai_knowledge.change_requests where id=u) or exists(select 1 from ai_knowledge.change_items where change_request_id=u) then raise exception 'STOP: invalid draft persisted'; end if;
   begin
    result:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog);
    if result is distinct from 'SAVED' or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='draft' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot#>>'{comparison,targets,0,entryId}'=target::text)<>1 then raise exception 'STOP: expanded draft persistence (%)',result; end if;
    if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog) is distinct from 'ALREADY_SAVED' then raise exception 'STOP: expanded replay'; end if;
    raise exception 'intentional saved rollback' using errcode='P05F7';
   exception when sqlstate 'P05F7' then null;
   end;
   result:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(jsonb_set(plan,'{proposals,0,facts,0,comparison,kind}','"uncertain"'),'{proposals,0,facts,0,uncertain}','true'),entries,catalog);
   if result is distinct from 'REVIEW_REQUIRED' or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='conflict' and proposed_minimum_role='owner' and required_approval_role='owner')<>1 then raise exception 'STOP: expanded review (%)',result; end if;
  else
   raise notice 'Fresh install: expanded billing-backed probe deferred';
  end if;
  raise exception 'intentional expanded fixture rollback' using errcode='P05F8';
 exception when sqlstate 'P05F8' then null;
 end;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_knowledge.approval_events)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent fixture or isolation changed'; end if;
end; $$;

commit;
select '__CLIENT_ID__' as client_id,'STEP 05F-3C-2A SQL PASS' as result,(select count(*) from ai_knowledge.knowledge_entries) as knowledge_entries,(select count(*) from ai_knowledge.change_requests) as change_requests,1 as verified_paged_writer;
