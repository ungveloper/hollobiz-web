-- STEP 05E-3C-2B-2 | __CLIENT_ID__ | literal context hints; no authority or scope bypass.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; m text:=c||'_match_exec'; w text:=c||'_conv_write';
begin
 if current_setting('server_encoding')<>'UTF8' or current_setting('transaction_isolation')<>'read committed' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.categories) then raise exception 'STOP: existing learning data requires migration review'; end if;
 if not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and f.prosecdef and f.provolatile='v' and r.rolname=e and f.prosrc=$previous_v3$
declare source text; source_intent text; proposal jsonb; attr jsonb; fact jsonb; snapshot jsonb; snapshots jsonb:='[]'::jsonb; seen text[]:=array[]::text[]; span_starts integer[]:=array[]::integer[]; span_ends integer[]:=array[]::integer[]; pos integer; finish_pos integer; idx integer; item_id uuid; matching integer:=0; fact_text text; comparison jsonb; target jsonb; kind text; target_count integer; actual_entries jsonb; actual_catalog jsonb; fingerprint text; hint jsonb; hint_key text;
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
   if not (fact ?& array['evidence','suggested_minimum_role','uncertain','comparison']) or (select count(*) from jsonb_object_keys(fact))<>4 or jsonb_typeof(fact->'evidence') is distinct from 'string' or jsonb_typeof(fact->'suggested_minimum_role') is distinct from 'string' or jsonb_typeof(fact->'uncertain') is distinct from 'boolean' then return 'INVALID_INPUT'; end if;
   fact_text:=fact->>'evidence'; pos:=strpos(source,fact_text); finish_pos:=pos+char_length(fact_text);
   if char_length(fact_text)>500 or fact_text !~ '[^[:space:]]' or pos=0 or strpos(substr(source,pos+1),fact_text)>0 or cardinality(seen)>=8 or fact_text=any(seen) or exists(select 1 from unnest(span_starts,span_ends) as x(s,e) where pos<x.e and finish_pos>x.s) or fact->>'suggested_minimum_role' not in ('public','staff','admin','owner') or (fact->'uncertain'='true'::jsonb and fact->>'suggested_minimum_role'<>'owner') then return 'INVALID_INPUT'; end if;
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
end; $previous_v3$) or not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.check_learning_pending_v1(text,uuid)') and f.prosecdef and f.provolatile='v' and r.rolname=m and f.prosrc=$previous_guard$
declare item record; target jsonb; identity_result jsonb; checked integer:=0; own_keys text[]; other_keys text[]; scanned integer;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_request is null then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from ai_knowledge.change_requests r where r.client_id=p_client and r.id=p_request and r.status='draft') then return 'PENDING_REVIEW_REQUIRED'; end if;
 -- Unknown legacy/open shapes cannot be treated as absence of a competing request.
 if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and ((i.proposed_snapshot->>'format'='learning_fact_v3' and jsonb_typeof(i.proposed_snapshot#>'{comparison,targets}')='array' and i.proposed_snapshot#>>'{comparison,kind}' in ('new','duplicate','update','conflict','uncertain')) is not true)) then return 'PENDING_REVIEW_REQUIRED'; end if;
 for item in select i.id,i.proposed_snapshot from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_request and i.status='draft' and i.target_type='entry' loop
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
end; $previous_guard$) or not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=to_regprocedure('ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and f.prosecdef and f.provolatile='v' and r.rolname=e and f.prosrc=$previous_v5$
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
end; $previous_v5$) then raise exception 'STOP: previous context boundaries required or already installed'; end if;
 if not has_function_privilege(w,'ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)','EXECUTE') or has_function_privilege(w,'ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)','EXECUTE') or has_function_privilege(w,'ai_knowledge.check_learning_pending_v1(text,uuid)','EXECUTE') or not has_function_privilege(e,'ai_knowledge.check_learning_pending_v1(text,uuid)','EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(m,'ai_knowledge','CREATE') or (select count(*) from pg_roles where rolname in(e,m,w) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=w or not rolcanlogin))<>3 or exists(select 1 from pg_auth_members a join pg_roles r on r.oid=a.member where r.rolname in(e,m,w)) then raise exception 'STOP: context roles'; end if;
end; $$;
create or replace function ai_knowledge.record_learning_draft_v3(p_client text,p_actor uuid,p_conversation uuid,p_user uuid,p_answer_billing uuid,p_structure_billing uuid,p_plan jsonb,p_entries jsonb,p_catalog jsonb) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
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
end; $$;
create or replace function ai_knowledge.check_learning_pending_v1(p_client text,p_request uuid) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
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
end; $$;
-- CREATE OR REPLACE retains ownership/ACL. No grants or new policies.
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; m text:=c||'_match_exec'; w text:=c||'_conv_write'; p regprocedure:='ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure; g regprocedure:='ai_knowledge.check_learning_pending_v1(text,uuid)'::regprocedure; v regprocedure:='ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure;
begin
 if (select count(*) from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid in(p,g,v) and f.prosecdef and f.provolatile='v' and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x))) and ((f.oid in(p,v) and r.rolname=e) or (f.oid=g and r.rolname=m)))<>3 or not has_function_privilege(w,v,'EXECUTE') or has_function_privilege(w,p,'EXECUTE') or has_function_privilege(w,g,'EXECUTE') or not has_function_privilege(e,g,'EXECUTE') or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid in(p,g,v) and a.grantee=0 and a.privilege_type='EXECUTE') or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_function_privilege(r.oid,p,'EXECUTE') or has_function_privilege(r.oid,g,'EXECUTE') or has_function_privilege(r.oid,v,'EXECUTE'))) then raise exception 'STOP: context ACL'; end if;
end; $$;
-- Positive fixtures only on rollback; use existing settled unused billing, never a new request.
do $$
declare c constant text:='__CLIENT_ID__'; a uuid; b uuid; b2 uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); result text; before_rows jsonb; after_rows jsonb; entries jsonb:='[]'; catalog jsonb:='{"categories":[],"attributes":[]}'; plan jsonb; comparison jsonb; context jsonb; fact_text text:='외래 환자 평일 오전 9시부터 진료';
begin
 comparison:=jsonb_build_object('kind','new','targets','[]'::jsonb,'exactDuplicateIds','[]'::jsonb,'normalizedDuplicateIds','[]'::jsonb,'snapshotFingerprint',repeat('a',64));
 context:='{"subject":"외래 환자","condition":"평일","value":"오전 9시부터","unit":"시"}'::jsonb;
 plan:=jsonb_build_object('intent','learning','proposals',jsonb_build_array(jsonb_build_object('category_id',null,'new_category_name','Context verification','base_revision_no',null,'evidence',fact_text,'attributes','[]'::jsonb,'facts',jsonb_build_array(jsonb_build_object('evidence',fact_text,'suggested_minimum_role','owner','uncertain',false,'comparison',comparison,'context',context)))));
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into before_rows;
 if ai_knowledge.record_learning_draft_v5(c,gen_random_uuid(),cv,u,msg,gen_random_uuid(),plan,entries,catalog) is distinct from 'SOURCE_NOT_READY' then raise exception 'STOP: context source guard'; end if;
 select x.actor_user_id,x.request_id,y.request_id into a,b,b2 from ai_billing.requests x join ai_billing.requests y on y.client_id=x.client_id and y.actor_user_id=x.actor_user_id and y.request_id<>x.request_id where x.client_id=c and x.status='completed' and y.status='completed' and x.cost_status in ('estimated','unavailable') and y.cost_status in ('estimated','unavailable') and not exists(select 1 from ai_knowledge.conversation_messages z where z.billing_request_id in(x.request_id,y.request_id)) and not exists(select 1 from ai_knowledge.change_requests z where z.structure_billing_request_id in(x.request_id,y.request_id)) limit 1;
 if b is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: unused settled billing pair missing; review'; end if;
 if b is not null then
  begin
   if ai_knowledge.record_completed_turn_v1(c,a,cv,u,msg,fact_text,'verification output','learning',b) is distinct from 'SAVED' then raise exception 'STOP: context source fixture'; end if;
   if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,context,condition}','"토요일"'),entries,catalog) is distinct from 'INVALID_INPUT' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,context,unit}','1'),entries,catalog) is distinct from 'INVALID_INPUT' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,context,value}','null'),entries,catalog) is distinct from 'INVALID_INPUT' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,context}',context||'{"extra":null}'::jsonb),entries,catalog) is distinct from 'INVALID_INPUT' then raise exception 'STOP: invalid context accepted'; end if;
   if exists(select 1 from ai_knowledge.change_requests where id=u) or exists(select 1 from ai_knowledge.change_items where change_request_id=u) then raise exception 'STOP: invalid context persisted'; end if;
   result:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog);
   if result is distinct from 'SAVED' or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='draft' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot#>'{fact,context}'=context and proposed_snapshot#>>'{fact,evidence}'=fact_text)<>1 then raise exception 'STOP: context draft persistence (%)',result; end if;
   if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog) is distinct from 'ALREADY_SAVED' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,context,condition}','null'),entries,catalog) is distinct from 'CONFLICT' then raise exception 'STOP: context replay'; end if;
   raise exception 'intentional context draft rollback' using errcode='P05F1';
  exception when sqlstate 'P05F1' then null;
  end;
  begin
   if ai_knowledge.record_completed_turn_v1(c,a,cv,u,msg,fact_text,'verification output','learning',b) is distinct from 'SAVED' then raise exception 'STOP: context review source'; end if;
   result:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,jsonb_set(jsonb_set(plan,'{proposals,0,facts,0,comparison,kind}','"uncertain"'),'{proposals,0,facts,0,uncertain}','true'),entries,catalog);
   if result is distinct from 'REVIEW_REQUIRED' or not exists(select 1 from ai_knowledge.change_requests where id=u and status='conflict' and structure_billing_request_id=b2) or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='conflict' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot#>'{fact,context}'=context and proposed_snapshot#>>'{comparison,kind}'='uncertain')<>1 then raise exception 'STOP: explicit uncertainty review (%)',result; end if;
   raise exception 'intentional context review rollback' using errcode='P05F2';
  exception when sqlstate 'P05F2' then null;
  end;
 else
  raise notice 'Fresh install: context positive billing-backed probe deferred';
 end if;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent context fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05E-3C-2B-2 SQL PASS' as result,(select count(*) from ai_knowledge.change_requests) as change_requests,(select count(*) from ai_knowledge.change_items) as change_items,2 as verified_context_functions;
