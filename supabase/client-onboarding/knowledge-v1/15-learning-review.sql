-- STEP 05E-3C-2B-1 | __CLIENT_ID__ | durable private conflict review; no approval or semantic identity.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; m text:=c||'_match_exec'; p regprocedure:=to_regprocedure('ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'); g regprocedure:=to_regprocedure('ai_knowledge.check_learning_pending_v1(text,uuid)');
begin
 if current_setting('server_encoding')<>'UTF8' or current_setting('transaction_isolation')<>'read committed' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if to_regprocedure('ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') is not null or exists(select 1 from pg_policy where polname='learning_review_insert' and polrelid in ('ai_knowledge.change_requests'::regclass,'ai_knowledge.change_items'::regclass)) then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=p and f.prosecdef and f.provolatile='v' and r.rolname=e and has_function_privilege(w,f.oid,'EXECUTE') and f.prosrc=$previous_v4$
declare result text;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_conversation is null or p_user is null then return 'INVALID_INPUT'; end if;
 if current_setting('transaction_isolation') is distinct from 'read committed' then return 'ISOLATION_REQUIRED'; end if;
 -- Same lock order as record_completed_turn_v1: conversation first, then tenant.
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:conversation:v1:'||p_client||':'||p_conversation::text,0));
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||p_client,0));
 begin
  result:=ai_knowledge.record_learning_draft_v3(p_client,p_actor,p_conversation,p_user,p_answer_billing,p_structure_billing,p_plan,p_entries,p_catalog);
  if result='SAVED' and ai_knowledge.check_learning_pending_v1(p_client,p_user) is distinct from 'CLEAR' then
   raise exception 'pending learning review required' using errcode='P05C1';
  end if;
  return result;
 exception when sqlstate 'P05C1' then return 'PENDING_REVIEW_REQUIRED';
 end;
end; $previous_v4$) or not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=g and f.prosecdef and f.provolatile='v' and r.rolname=m and has_function_privilege(e,f.oid,'EXECUTE') and not has_function_privilege(w,f.oid,'EXECUTE') and f.prosrc=$previous_guard$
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
end; $previous_guard$) then raise exception 'STOP: exact previous guards required'; end if;
 if (select count(*) from pg_roles where rolname in(e,w,m) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=w or not rolcanlogin))<>3 or exists(select 1 from pg_auth_members a join pg_roles r on r.oid=a.member where r.rolname in(e,w,m)) or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(w,'ai_knowledge','CREATE') or has_schema_privilege(m,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe roles'; end if;
 if exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (not a.relrowsecurity or has_table_privilege(w,a.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,a.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relname in ('change_requests','change_items') and (has_table_privilege(e,a.oid,'UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(e,a.oid,'UPDATE'))) then raise exception 'STOP: unexpected write privileges'; end if;
 if (select count(*) from pg_index where indexrelid in (to_regclass('ai_knowledge.learning_pending_targets_idx'),to_regclass('ai_knowledge.learning_pending_scope_idx'),to_regclass('ai_knowledge.learning_pending_scope_unknown_idx')) and indisvalid and indisready)<>3 or not has_function_privilege(e,'ai_knowledge.learning_scope_keys_v1(jsonb)','EXECUTE') or has_function_privilege(w,'ai_knowledge.learning_scope_keys_v1(jsonb)','EXECUTE') then raise exception 'STOP: scope boundary missing'; end if;
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.categories) then raise exception 'STOP: existing learning data requires migration review'; end if;
 execute format('grant create on schema ai_knowledge to %I',e);
end; $$;
-- Additional INSERT-only RLS: no role, table grant, UPDATE or DELETE privilege is introduced.
-- The trusted executor can write conflict envelopes, not approve or edit existing rows.
create policy learning_review_insert on ai_knowledge.change_requests for insert to __CLIENT_ID___conv_exec with check(client_id='__CLIENT_ID__' and status='conflict' and version=1 and conversation_id is not null and source_message_id=id and structure_billing_request_id is not null);
create policy learning_review_insert on ai_knowledge.change_items for insert to __CLIENT_ID___conv_exec with check(client_id='__CLIENT_ID__' and status='conflict' and target_type='entry' and operation='create' and target_id is null and base_revision_no is null and before_snapshot is null and proposed_minimum_role='owner' and required_approval_role='owner' and idempotency_key=id and proposed_snapshot->>'format'='learning_fact_v3');
-- Stage and validate with the original v3. A guard denial is NOT a clear draft.
-- Capture only this transaction's new, fully validated items, roll back their draft insertion,
-- then insert the identical private envelopes with conflict state. No existing row is changed.
create function ai_knowledge.record_learning_draft_v5(p_client text,p_actor uuid,p_conversation uuid,p_user uuid,p_answer_billing uuid,p_structure_billing uuid,p_plan jsonb,p_entries jsonb,p_catalog jsonb) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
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
end; $$;
revoke all on function ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) owner to __CLIENT_ID___conv_exec;
revoke execute on function ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) from __CLIENT_ID___conv_write;
grant execute on function ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) to __CLIENT_ID___conv_write;
revoke create on schema ai_knowledge from __CLIENT_ID___conv_exec;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; m text:=c||'_match_exec'; p regprocedure:='ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure; old regprocedure:='ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure;
begin
 if not exists(select 1 from pg_proc f join pg_roles r on r.oid=f.proowner where f.oid=p and f.prosecdef and f.provolatile='v' and r.rolname=e and 'row_security=on'=any(f.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(f.proconfig) q(x)))) or not has_function_privilege(w,p,'EXECUTE') or has_function_privilege(w,old,'EXECUTE') or has_function_privilege(w,'ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)','EXECUTE') or has_function_privilege(w,'ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') or has_function_privilege(w,'ai_knowledge.record_learning_draft_v1(text,uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid in(p,old) and a.grantee=0 and a.privilege_type='EXECUTE') or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_match_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_function_privilege(r.oid,p,'EXECUTE') or has_function_privilege(r.oid,old,'EXECUTE'))) then raise exception 'STOP: review wrapper ACL'; end if;
 if (select count(*) from pg_policy a where a.polname='learning_review_insert' and a.polcmd='a' and a.polroles=array[(select oid from pg_roles where rolname=e)] and a.polrelid in ('ai_knowledge.change_requests'::regclass,'ai_knowledge.change_items'::regclass))<>2 or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relname in ('change_requests','change_items') and (has_table_privilege(e,a.oid,'UPDATE,DELETE,TRUNCATE') or has_any_column_privilege(e,a.oid,'UPDATE'))) then raise exception 'STOP: review INSERT-only policy'; end if;
end; $$;
-- Rollback-only normal and conflict staging with existing unused settled billing.
do $$
declare c constant text:='__CLIENT_ID__'; a uuid; b uuid; b2 uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); blocker uuid:=gen_random_uuid(); bi uuid:=gen_random_uuid(); v text; before_rows jsonb; after_rows jsonb; entries jsonb:='[]'::jsonb; catalog jsonb:='{"categories":[],"attributes":[]}'::jsonb; plan jsonb; comparison jsonb;
begin
 comparison:=jsonb_build_object('kind','new','targets','[]'::jsonb,'exactDuplicateIds','[]'::jsonb,'normalizedDuplicateIds','[]'::jsonb,'snapshotFingerprint',repeat('a',64));
 plan:=jsonb_build_object('intent','learning','proposals',jsonb_build_array(jsonb_build_object('category_id',null,'new_category_name','Review verification','base_revision_no',null,'evidence','verification','attributes','[]'::jsonb,'facts',jsonb_build_array(jsonb_build_object('evidence','verification','suggested_minimum_role','owner','uncertain',false,'comparison',comparison)))));
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into before_rows;
 select x.actor_user_id,x.request_id,y.request_id into a,b,b2 from ai_billing.requests x join ai_billing.requests y on y.client_id=x.client_id and y.actor_user_id=x.actor_user_id and y.request_id<>x.request_id where x.client_id=c and x.status='completed' and y.status='completed' and x.cost_status in ('estimated','unavailable') and y.cost_status in ('estimated','unavailable') and not exists(select 1 from ai_knowledge.conversation_messages z where z.billing_request_id in(x.request_id,y.request_id)) and not exists(select 1 from ai_knowledge.change_requests z where z.structure_billing_request_id in(x.request_id,y.request_id)) limit 1;
 if b is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: unused settled billing pair missing; review'; end if;
 if ai_knowledge.record_learning_draft_v5(c,gen_random_uuid(),cv,u,msg,gen_random_uuid(),plan,entries,catalog) is distinct from 'SOURCE_NOT_READY' or ai_knowledge.record_learning_draft_v5(c||'_other',gen_random_uuid(),cv,u,msg,gen_random_uuid(),plan,entries,catalog) is distinct from 'INVALID_INPUT' then raise exception 'STOP: v5 source/tenant guard'; end if;
 if b is not null then
  begin
   if ai_knowledge.record_completed_turn_v1(c,a,cv,u,msg,'verification input','verification output','learning',b) is distinct from 'SAVED' then raise exception 'STOP: normal review source'; end if;
   v:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'SAVED' or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='draft')<>1 then raise exception 'STOP: v5 clear'; end if;
   v:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'ALREADY_SAVED' then raise exception 'STOP: v5 replay'; end if;
   raise exception 'intentional clear staging rollback' using errcode='P05B7';
  exception when sqlstate 'P05B7' then null;
  end;
  begin
   plan:=jsonb_set(plan,'{proposals,0,facts}',(plan#>'{proposals,0,facts}')||jsonb_build_array(jsonb_build_object('evidence','input','suggested_minimum_role','owner','uncertain',true,'comparison',comparison)));
   v:=ai_knowledge.record_completed_turn_v1(c,a,cv,u,msg,'verification input','verification output','learning',b);
   if v is distinct from 'SAVED' then raise exception 'STOP: review source probe'; end if;
   insert into ai_knowledge.change_requests(id,client_id,proposed_by,status) values(blocker,c,a,'pending');
   insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(bi,c,blocker,'entry','create',jsonb_build_object('format','learning_fact_v3','category',jsonb_build_object('category_id',null,'new_category_name','Review verification','base_revision_no',null),'attributes','[]'::jsonb,'fact',jsonb_build_object('evidence','different wording'),'comparison',comparison),'owner','owner','pending',bi);
   if ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,gen_random_uuid(),plan,entries,catalog) is distinct from 'BILLING_NOT_SETTLED' or ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,jsonb_build_object('categories',jsonb_build_array('stale'),'attributes','[]'::jsonb)) is distinct from 'STALE_COMPARISON' then raise exception 'STOP: v5 billing/freshness'; end if;
   v:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'REVIEW_REQUIRED' or not exists(select 1 from ai_knowledge.change_requests where id=u and client_id=c and status='conflict' and source_message_id=u and structure_billing_request_id=b2 and proposed_by=a and version=1) or not exists(select 1 from ai_knowledge.change_items where change_request_id=u and id=md5('learning-fact-v3:'||u::text||':1')::uuid and status='conflict' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot->>'format'='learning_fact_v3' and proposed_snapshot#>>'{fact,evidence}'='verification' and proposed_snapshot->'comparison'=comparison and idempotency_key=id) or (select count(*) from ai_knowledge.change_items where change_request_id=u)<>2 or not exists(select 1 from ai_knowledge.change_items where change_request_id=u and id=md5('learning-fact-v3:'||u::text||':2')::uuid and status='conflict' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot#>>'{fact,evidence}'='input' and idempotency_key=id) or not exists(select 1 from ai_knowledge.change_items where id=bi and status='pending' and proposed_snapshot#>>'{fact,evidence}'='different wording') or not exists(select 1 from ai_knowledge.change_requests where id=blocker and status='pending') then raise exception 'STOP: review preservation or prior row mismatch (%)',v; end if;
   if not exists(select 1 from ai_knowledge.conversation_messages where id=u and role='user' and content='verification input') then raise exception 'STOP: conflict source not preserved'; end if;
   -- Conflict rows intentionally remain invisible to the draft-only replay path. Duplicate replay fails closed.
   v:=ai_knowledge.record_learning_draft_v5(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'CONFLICT' or (select count(*) from ai_knowledge.change_items where change_request_id=u)<>2 then raise exception 'STOP: conflict replay duplication'; end if;
   raise exception 'intentional review staging rollback' using errcode='P05B8';
  exception when sqlstate 'P05B8' then null;
  end;
 else
  raise notice 'Fresh install: review v5 positive billing-backed probe deferred';
 end if;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent review v5 fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05E-3C-2B-1 SQL PASS' as result,(select count(*) from ai_knowledge.change_requests) as change_requests,(select count(*) from ai_knowledge.change_items) as change_items,2 as verified_review_policies;
