-- STEP 05E-3C-1 | __CLIENT_ID__ | serialized private draft staging, not approval.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; m text:=c||'_match_exec'; old regprocedure:=to_regprocedure('ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'); f regprocedure:=to_regprocedure('ai_knowledge.find_learning_identity_v1(text,text)');
begin
 if current_setting('server_encoding')<>'UTF8' or current_setting('transaction_isolation')<>'read committed' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if to_regprocedure('ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') is not null or to_regprocedure('ai_knowledge.check_learning_pending_v1(text,uuid)') is not null or to_regclass('ai_knowledge.learning_pending_targets_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=old and p.prosecdef and p.provolatile='v' and r.rolname=e and has_function_privilege(w,p.oid,'EXECUTE')) or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=f and p.prosecdef and r.rolname=m and has_function_privilege(e,p.oid,'EXECUTE') and not has_function_privilege(w,p.oid,'EXECUTE')) or (select count(*) from pg_index where indexrelid in (to_regclass('ai_knowledge.learning_identity_draft_idx'),to_regclass('ai_knowledge.learning_identity_unsupported_idx'),to_regclass('ai_knowledge.learning_search_gin_idx')) and indisvalid and indisready)<>3 then raise exception 'STOP: previous boundaries required'; end if;
 if (select count(*) from pg_roles where rolname in(e,w,m) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=w or not rolcanlogin))<>3 or exists(select 1 from pg_auth_members a join pg_roles r on r.oid=a.member where r.rolname in(e,w,m)) or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(w,'ai_knowledge','CREATE') or has_schema_privilege(m,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe roles'; end if;
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.categories) then raise exception 'STOP: existing learning data requires migration review'; end if;
 execute format('grant create on schema ai_knowledge to %I, %I',e,m);
end; $$;
-- Nonunique lookup: IDs in proposal comparison targets, not a semantic identity constraint.
create index learning_pending_targets_idx on ai_knowledge.change_items using gin ((proposed_snapshot#>'{comparison,targets}') jsonb_path_ops) where status in ('draft','pending','conflict') and target_type='entry' and proposed_snapshot->>'format'='learning_fact_v3';
-- Internal guard runs AFTER v3 has validated and staged the draft, but before commit.
-- The match executor has existing read-only open-item RLS; never return other item IDs or text.
create function ai_knowledge.check_learning_pending_v1(p_client text,p_request uuid) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare item record; target jsonb; identity_result jsonb; checked integer:=0;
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
 return 'CLEAR';
end; $$;
revoke all on function ai_knowledge.check_learning_pending_v1(text,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.check_learning_pending_v1(text,uuid) owner to __CLIENT_ID___match_exec;
grant execute on function ai_knowledge.check_learning_pending_v1(text,uuid) to __CLIENT_ID___conv_exec;
-- Keep v3's validation, exact replay, snapshot equality and private staging intact.
-- Every future approved-knowledge mutation must share this tenant lock; STEP 06 must revalidate.
create function ai_knowledge.record_learning_draft_v4(p_client text,p_actor uuid,p_conversation uuid,p_user uuid,p_answer_billing uuid,p_structure_billing uuid,p_plan jsonb,p_entries jsonb,p_catalog jsonb) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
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
end; $$;
revoke all on function ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) owner to __CLIENT_ID___conv_exec;
revoke execute on function ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) from __CLIENT_ID___conv_write;
grant execute on function ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb) to __CLIENT_ID___conv_write;
revoke create on schema ai_knowledge from __CLIENT_ID___conv_exec,__CLIENT_ID___match_exec;
-- Verify ACLs, pending evidence, target overlap and rollback; no permanent test data.
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_conv_exec'; w text:=c||'_conv_write'; m text:=c||'_match_exec'; p regprocedure:='ai_knowledge.record_learning_draft_v4(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure; g regprocedure:='ai_knowledge.check_learning_pending_v1(text,uuid)'::regprocedure; old regprocedure:='ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)'::regprocedure; actor uuid:=gen_random_uuid(); r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); i1 uuid:=gen_random_uuid(); i2 uuid:=gen_random_uuid(); t uuid:=gen_random_uuid(); baseline bigint; s1 jsonb; s2 jsonb;
begin
 if not has_function_privilege(w,p,'EXECUTE') or has_function_privilege(w,old,'EXECUTE') or has_function_privilege(w,g,'EXECUTE') or not has_function_privilege(e,g,'EXECUTE') or has_function_privilege(w,'ai_knowledge.record_learning_draft_v1(text,uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') or has_function_privilege(w,'ai_knowledge.record_learning_draft_v2(text,uuid,uuid,uuid,uuid,uuid,jsonb)','EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(m,'ai_knowledge','CREATE') or exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspect',c||'_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_function_privilege(a.oid,p,'EXECUTE') or has_function_privilege(a.oid,g,'EXECUTE') or has_function_privilege(a.oid,old,'EXECUTE'))) or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid in(p,g,old) and a.grantee=0 and a.privilege_type='EXECUTE') or (select count(*) from pg_proc f join pg_roles r on r.oid=f.proowner where f.prosecdef and f.provolatile='v' and ((f.oid=p and r.rolname=e) or (f.oid=g and r.rolname=m)))<>2 then raise exception 'STOP: pending guard grants'; end if;
 if not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.learning_pending_targets_idx') and indisvalid and indisready) then raise exception 'STOP: target index invalid'; end if;
 if ai_knowledge.check_learning_pending_v1(c||'_other',r1) is distinct from 'INVALID_INPUT' or ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' or ai_knowledge.record_learning_draft_v4(c||'_other',actor,r1,r2,i1,i2,'{}','[]','{}') is distinct from 'INVALID_INPUT' then raise exception 'STOP: pending guard tenant/source'; end if;
 select count(*) into baseline from ai_billing.requests;
 s1:=jsonb_build_object('format','learning_fact_v3','fact',jsonb_build_object('evidence','verification 09:00'),'comparison',jsonb_build_object('kind','update','targets',jsonb_build_array(jsonb_build_object('entryId',t,'baseRevisionNo',1))));
 s2:=jsonb_build_object('format','learning_fact_v3','fact',jsonb_build_object('evidence',E'verification\t09:00'),'comparison',jsonb_build_object('kind','new','targets','[]'::jsonb));
 begin
  insert into ai_knowledge.change_requests(id,client_id,proposed_by,status) values(r1,c,actor,'draft'),(r2,c,actor,'pending');
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(i1,c,r1,'entry','create',s1,'owner','owner','draft',i1);
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: single pending row'; end if;
  insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(i2,c,r2,'entry','create',s2,'owner','owner','pending',i2);
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: normalized competing draft'; end if;
  update ai_knowledge.change_items set proposed_snapshot=jsonb_set(s2,'{fact,evidence}','"verification 10:00"') where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: different numeric evidence'; end if;
  update ai_knowledge.change_items set proposed_snapshot=jsonb_set(jsonb_set(proposed_snapshot,'{comparison,kind}','"update"'),'{comparison,targets}',jsonb_build_array(jsonb_build_object('entryId',t,'baseRevisionNo',2))) where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: overlapping target revisions'; end if;
  update ai_knowledge.change_items set status='rejected' where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'CLEAR' then raise exception 'STOP: terminal item exclusion'; end if;
  update ai_knowledge.change_items set status='pending',proposed_snapshot='{"format":"unknown"}'::jsonb where id=i2;
  if ai_knowledge.check_learning_pending_v1(c,r1) is distinct from 'PENDING_REVIEW_REQUIRED' then raise exception 'STOP: unknown open format'; end if;
  raise exception 'intentional pending guard rollback' using errcode='P05C2';
 exception when sqlstate 'P05C2' then null;
 end;
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or baseline<>(select count(*) from ai_billing.requests) then raise exception 'STOP: persistent guard fixture'; end if;
end; $$;
-- Positive v4 wrapper probe using existing settled but unused billing, never a paid call.
-- Fresh onboarding has no billing pair and defers this positive probe.
do $$
declare c constant text:='__CLIENT_ID__'; a uuid; b uuid; b2 uuid; cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); msg uuid:=gen_random_uuid(); blocker uuid:=gen_random_uuid(); bi uuid:=gen_random_uuid(); v text; before_rows jsonb; after_rows jsonb; entries jsonb:='[]'::jsonb; catalog jsonb:='{"categories":[],"attributes":[]}'::jsonb; plan jsonb; comparison jsonb;
begin
 comparison:=jsonb_build_object('kind','new','targets','[]'::jsonb,'exactDuplicateIds','[]'::jsonb,'normalizedDuplicateIds','[]'::jsonb,'snapshotFingerprint',repeat('a',64));
 plan:=jsonb_build_object('intent','learning','proposals',jsonb_build_array(jsonb_build_object('category_id',null,'new_category_name','Verification','base_revision_no',null,'evidence','verification','attributes','[]'::jsonb,'facts',jsonb_build_array(jsonb_build_object('evidence','verification','suggested_minimum_role','owner','uncertain',false,'comparison',comparison)))));
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into before_rows;
 if ai_knowledge.record_learning_draft_v4(c,gen_random_uuid(),cv,u,msg,gen_random_uuid(),plan,entries,catalog) is distinct from 'SOURCE_NOT_READY' then raise exception 'STOP: v4 source guard'; end if;
 select x.actor_user_id,x.request_id,y.request_id into a,b,b2 from ai_billing.requests x join ai_billing.requests y on y.client_id=x.client_id and y.actor_user_id=x.actor_user_id and y.request_id<>x.request_id where x.client_id=c and x.status='completed' and y.status='completed' and x.cost_status in ('estimated','unavailable') and y.cost_status in ('estimated','unavailable') and not exists(select 1 from ai_knowledge.conversation_messages z where z.billing_request_id in(x.request_id,y.request_id)) and not exists(select 1 from ai_knowledge.change_requests z where z.structure_billing_request_id in(x.request_id,y.request_id)) limit 1;
 if b is null and c in ('hollobiz','cheongmaek') then raise exception 'STOP: unused settled billing pair missing; review'; end if;
 if b is not null then
  begin
   v:=ai_knowledge.record_completed_turn_v1(c,a,cv,u,msg,'verification input','verification output','learning',b);
   if v is distinct from 'SAVED' then raise exception 'STOP: v4 source probe'; end if;
   if ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,gen_random_uuid(),plan,entries,catalog) is distinct from 'BILLING_NOT_SETTLED' then raise exception 'STOP: v4 billing guard'; end if;
   if ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,plan,entries,jsonb_build_object('categories',jsonb_build_array('stale'),'attributes','[]'::jsonb)) is distinct from 'STALE_COMPARISON' then raise exception 'STOP: v4 freshness guard'; end if;
   insert into ai_knowledge.change_requests(id,client_id,proposed_by,status) values(blocker,c,a,'pending');
   insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(bi,c,blocker,'entry','create',jsonb_build_object('format','learning_fact_v3','fact',jsonb_build_object('evidence',' verification '),'comparison',comparison),'owner','owner','pending',bi);
   v:=ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'PENDING_REVIEW_REQUIRED' or exists(select 1 from ai_knowledge.change_requests where id=u) or exists(select 1 from ai_knowledge.change_items where change_request_id=u) then raise exception 'STOP: v4 competing draft atomic rollback (%)',v; end if;
   update ai_knowledge.change_items set status='rejected' where id=bi;
   v:=ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,plan,entries,catalog);
   if v is distinct from 'SAVED' or (select count(*) from ai_knowledge.change_items where change_request_id=u and status='draft' and proposed_minimum_role='owner' and required_approval_role='owner' and proposed_snapshot->>'format'='learning_fact_v3')<>1 then raise exception 'STOP: v4 positive stage (%)',v; end if;
   if ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,plan,entries,catalog) is distinct from 'ALREADY_SAVED' then raise exception 'STOP: v4 exact replay'; end if;
   if ai_knowledge.record_learning_draft_v4(c,a,cv,u,b,b2,jsonb_set(plan,'{proposals,0,facts,0,suggested_minimum_role}','"staff"'),entries,catalog) is distinct from 'CONFLICT' then raise exception 'STOP: v4 changed replay'; end if;
   raise exception 'intentional v4 staging rollback' using errcode='P05C3';
  exception when sqlstate 'P05C3' then null;
  end;
 else
  raise notice 'Fresh install: v4 positive billing-backed probe deferred';
 end if;
 select jsonb_build_array((select count(*) from ai_billing.requests),(select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.approval_events)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent v4 fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05E-3C-1 SQL PASS' as result,(select count(*) from ai_knowledge.change_requests) as change_requests,(select count(*) from ai_knowledge.change_items) as change_items,1 as verified_indexes;
