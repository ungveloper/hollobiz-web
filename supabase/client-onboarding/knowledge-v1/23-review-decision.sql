-- STEP 06D-1 | __CLIENT_ID__ | root-server reject of open proposals and overflow marker resolution.
-- No knowledge, marker or billing mutation and no deletion. Install while service requests are idle. Do not rerun after PASS.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_decide_exec'; w text:=c||'_conv_write'; q text:=c||'_review_exec';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 -- Duplicate-run guard: every object this step creates must be absent.
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.decide_review_v1(text,text,uuid,bigint,uuid,uuid,text)') is not null or to_regprocedure('ai_knowledge.read_review_queue_v2(text,text,timestamptz,uuid,integer)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname in ('review_decision_read','review_decision_update','review_decision_insert','review_queue_resolution_read')) or to_regclass('ai_knowledge.review_decision_once_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer)') and p.prosecdef and r.rolname=q and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(w,p.oid,'EXECUTE')) or exists(select 1 from pg_proc p where p.oid=to_regprocedure('ai_knowledge.learning_scope_keys_v1(jsonb)') and (p.prosecdef or p.provolatile<>'i')) or to_regprocedure('ai_knowledge.learning_scope_keys_v1(jsonb)') is null or to_regprocedure('ai_knowledge.read_review_detail_v1(text,text,uuid,bigint)') is null or to_regprocedure('ai_knowledge.read_review_current_v1(text,uuid,bigint)') is null then raise exception 'STOP: previous review steps required'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: existing writer direct access'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.conversation_messages,ai_knowledge.change_requests,ai_knowledge.change_items,ai_knowledge.approval_events,ai_knowledge.audit_events in share row exclusive mode;
 -- Existing review data is kept as is; this step only adds a decision path. Names below are new and unused.
 if exists(select 1 from ai_knowledge.audit_events where action in ('review.proposal.reject','review.overflow.resolve')) then raise exception 'STOP: unexpected decision records'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 execute format('grant create on schema ai_knowledge to %I',q);
 -- Updated rows must stay visible to the executor's own SELECT policy; columns stay limited to id, status and version.
 execute format('create policy review_decision_read on ai_knowledge.change_requests for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_decision_update on ai_knowledge.change_requests for update to %I using(client_id=%L and status in (''draft'',''pending'',''conflict'')) with check(client_id=%L and status=''rejected'')',e,c,c);
 execute format('create policy review_decision_read on ai_knowledge.change_items for select to %I using(client_id=%L)',e,c);
 execute format('create policy review_decision_update on ai_knowledge.change_items for update to %I using(client_id=%L and status in (''draft'',''pending'',''conflict'')) with check(client_id=%L and status=''rejected'')',e,c,c);
 execute format('create policy review_decision_insert on ai_knowledge.approval_events for insert to %I with check(client_id=%L and decision=''reject'' and effective_role=''platform_admin'' and result_revision_no is null)',e,c);
 execute format('create policy review_decision_read on ai_knowledge.audit_events for select to %I using(client_id=%L and action in (''review.proposal.reject'',''review.overflow.resolve''))',e,c);
 execute format('create policy review_decision_insert on ai_knowledge.audit_events for insert to %I with check(client_id=%L and actor_user_id is not null and result=''success'' and ((action=''review.proposal.reject'' and target_type=''change_request'') or (action=''review.overflow.resolve'' and target_type=''conversation_message'')))',e,c);
 execute format('create policy review_decision_read on ai_knowledge.conversation_messages for select to %I using(client_id=%L and role=''user'' and intent=''review_overflow'')',e,c);
 execute format('create policy review_queue_resolution_read on ai_knowledge.audit_events for select to %I using(client_id=%L and action=''review.overflow.resolve'' and target_type=''conversation_message'' and result=''success'')',q,c);
end; $$;
grant select(client_id,id,status,version) on ai_knowledge.change_requests to __CLIENT_ID___decide_exec;
grant update(status,version,updated_at) on ai_knowledge.change_requests to __CLIENT_ID___decide_exec;
grant select(client_id,id,change_request_id,status) on ai_knowledge.change_items to __CLIENT_ID___decide_exec;
grant update(status) on ai_knowledge.change_items to __CLIENT_ID___decide_exec;
grant insert(client_id,change_item_id,actor_user_id,decision,effective_role,reason,idempotency_key) on ai_knowledge.approval_events to __CLIENT_ID___decide_exec;
grant select(client_id,action,target_type,target_id,correlation_id,result) on ai_knowledge.audit_events to __CLIENT_ID___decide_exec;
grant insert(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata) on ai_knowledge.audit_events to __CLIENT_ID___decide_exec;
grant select(client_id,id,conversation_id,role,intent) on ai_knowledge.conversation_messages to __CLIENT_ID___decide_exec;
grant select(client_id,action,target_type,target_id,result) on ai_knowledge.audit_events to __CLIENT_ID___review_exec;
-- Updating change_items maintains the existing pending-scope expression indexes, which call this pure helper.
grant execute on function ai_knowledge.learning_scope_keys_v1(jsonb) to __CLIENT_ID___decide_exec;
-- One decision per proposal or overflow marker, enforced by the database as well as the function.
create unique index review_decision_once_idx on ai_knowledge.audit_events(client_id,action,target_id) where action in ('review.proposal.reject','review.overflow.resolve');
-- A trusted server must authorize platform root before invoking. No caller-supplied role or status.
-- Reject closes the whole open proposal; overflow resolution only records that the marker was handled.
create function ai_knowledge.decide_review_v1(p_client text,p_kind text,p_review_id uuid,p_version bigint,p_actor uuid,p_request_id uuid,p_reason text)
returns jsonb language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare r record; m record; done record; n bigint; changed bigint; open_items bigint;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_review_id is null or p_actor is null or p_request_id is null or (p_kind='proposal' and (p_version is null or p_version<=0)) or (p_kind='overflow' and (p_version is not null or p_reason is not null)) or (p_reason is not null and (p_reason<>btrim(p_reason) or char_length(p_reason) not between 1 and 500 or p_reason ~ '[\x01-\x09\x0b-\x1f\x7f]')) then return '{"status":"invalid"}'::jsonb; end if;
 if current_setting('transaction_isolation')<>'read committed' then return '{"status":"invalid"}'::jsonb; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||p_client,0));
 if p_kind='proposal' then
  select a.correlation_id into done from ai_knowledge.audit_events a where a.client_id=p_client and a.action='review.proposal.reject' and a.target_type='change_request' and a.target_id=p_review_id::text;
  if found then return case when done.correlation_id=p_request_id then '{"status":"ok","result":"already_done"}'::jsonb else '{"status":"closed"}'::jsonb end; end if;
  select q.status,q.version into r from ai_knowledge.change_requests q where q.client_id=p_client and q.id=p_review_id and q.status in ('draft','pending','conflict') for update;
  if not found then return '{"status":"not_found"}'::jsonb; end if;
  if r.version is distinct from p_version then return '{"status":"stale"}'::jsonb; end if;
  select count(*),count(*) filter(where i.status in ('draft','pending','conflict')) into n,open_items from (select i.status from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id limit 51) i;
  if n>50 then return '{"status":"too_large"}'::jsonb; end if;
  if n=0 or open_items<>n then return '{"status":"invalid"}'::jsonb; end if;
  update ai_knowledge.change_items i set status='rejected' where i.client_id=p_client and i.change_request_id=p_review_id and i.status in ('draft','pending','conflict');
  get diagnostics changed=row_count;
  if changed<>n then raise exception 'Review decision item mismatch' using errcode='40001'; end if;
  update ai_knowledge.change_requests q set status='rejected',version=q.version+1,updated_at=now() where q.client_id=p_client and q.id=p_review_id and q.version=p_version and q.status in ('draft','pending','conflict');
  get diagnostics changed=row_count;
  if changed<>1 then raise exception 'Review decision version mismatch' using errcode='40001'; end if;
  insert into ai_knowledge.approval_events(client_id,change_item_id,actor_user_id,decision,effective_role,reason,idempotency_key)
   select p_client,i.id,p_actor,'reject','platform_admin',p_reason,md5('review-decision:v1:'||p_request_id::text||':'||i.id::text)::uuid from ai_knowledge.change_items i where i.client_id=p_client and i.change_request_id=p_review_id;
  get diagnostics changed=row_count;
  if changed<>n then raise exception 'Review decision event mismatch' using errcode='40001'; end if;
  insert into ai_knowledge.audit_events(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata)
   values(p_client,p_actor,'review.proposal.reject','change_request',p_review_id::text,p_request_id,'success',jsonb_build_object('fromStatus',r.status,'fromVersion',r.version::text,'items',n,'reason',p_reason is not null));
  return jsonb_build_object('status','ok','result','rejected','requestVersion',(r.version+1)::text);
 end if;
 select q.id,q.conversation_id into m from ai_knowledge.conversation_messages q where q.client_id=p_client and q.id=p_review_id and q.role='user' and q.intent='review_overflow';
 if not found then return '{"status":"not_found"}'::jsonb; end if;
 select a.correlation_id into done from ai_knowledge.audit_events a where a.client_id=p_client and a.action='review.overflow.resolve' and a.target_type='conversation_message' and a.target_id=p_review_id::text;
 if found then return case when done.correlation_id=p_request_id then '{"status":"ok","result":"already_done"}'::jsonb else '{"status":"closed"}'::jsonb end; end if;
 insert into ai_knowledge.audit_events(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata)
  values(p_client,p_actor,'review.overflow.resolve','conversation_message',p_review_id::text,p_request_id,'success',jsonb_build_object('conversationId',m.conversation_id));
 return '{"status":"ok","result":"resolved"}'::jsonb;
end; $$;
-- Same metadata contract as v1; resolved overflow markers leave the queue. Markers themselves are never changed.
create function ai_knowledge.read_review_queue_v2(p_client text,p_kind text,p_after_at timestamptz,p_after_id uuid,p_limit integer)
returns table(review_id uuid,conversation_id uuid,source_message_id uuid,review_status text,request_version bigint,created_at timestamptz)
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
begin
 if p_client is distinct from '__CLIENT_ID__' or p_kind is null or p_kind not in ('proposal','overflow') or p_limit is null or p_limit not between 1 and 50 or (p_after_at is null)<>(p_after_id is null) or (p_after_at is not null and not isfinite(p_after_at)) then return; end if;
 if p_kind='proposal' then
  return query select r.id,r.conversation_id,r.source_message_id,r.status,r.version,r.created_at from ai_knowledge.change_requests r
   where r.client_id=p_client and r.status in ('draft','pending','conflict') and (p_after_at is null or (r.created_at,r.id)<(p_after_at,p_after_id))
   order by r.created_at desc,r.id desc limit p_limit;
 else
  return query select m.id,m.conversation_id,m.id,m.intent,null::bigint,m.created_at from ai_knowledge.conversation_messages m
   where m.client_id=p_client and m.role='user' and m.intent='review_overflow' and (p_after_at is null or (m.created_at,m.id)<(p_after_at,p_after_id))
   and not exists(select 1 from ai_knowledge.audit_events a where a.client_id=p_client and a.action='review.overflow.resolve' and a.target_type='conversation_message' and a.result='success' and a.target_id=m.id::text)
   order by m.created_at desc,m.id desc limit p_limit;
 end if;
end; $$;
revoke all on function ai_knowledge.decide_review_v1(text,text,uuid,bigint,uuid,uuid,text) from public,anon,authenticated,service_role,supabase_auth_admin;
revoke all on function ai_knowledge.read_review_queue_v2(text,text,timestamptz,uuid,integer) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.decide_review_v1(text,text,uuid,bigint,uuid,uuid,text) owner to __CLIENT_ID___decide_exec;
alter function ai_knowledge.read_review_queue_v2(text,text,timestamptz,uuid,integer) owner to __CLIENT_ID___review_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___decide_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___review_exec;
grant execute on function ai_knowledge.decide_review_v1(text,text,uuid,bigint,uuid,uuid,text) to __CLIENT_ID___conv_write;
grant execute on function ai_knowledge.read_review_queue_v2(text,text,timestamptz,uuid,integer) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_decide_exec'; w text:=c||'_conv_write'; q text:=c||'_review_exec'; f regprocedure:='ai_knowledge.decide_review_v1(text,text,uuid,bigint,uuid,uuid,text)'::regprocedure; g regprocedure:='ai_knowledge.read_review_queue_v2(text,text,timestamptz,uuid,integer)'::regprocedure;
 actor uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); r3 uuid:=gen_random_uuid(); k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); k3 uuid:=gen_random_uuid(); before_rows jsonb; after_rows jsonb; t timestamptz:='2020-01-02T00:00:00Z';
begin
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,q,w)) or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(q,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and (has_schema_privilege(e,n.oid,'USAGE,CREATE') or has_schema_privilege(q,n.oid,'USAGE,CREATE'))) then raise exception 'STOP: unsafe decision executor'; end if;
 if (select count(*) from pg_proc p join pg_roles a on a.oid=p.proowner where (p.oid=f and a.rolname=e and p.provolatile='v') or (p.oid=g and a.rolname=q and p.provolatile='s'))<>2 or exists(select 1 from pg_proc p where p.oid in (f,g) and not (p.prosecdef and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) q(x))))) or not has_function_privilege(w,f,'EXECUTE') or not has_function_privilege(w,g,'EXECUTE') or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid in (f,g) and a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (a.grantee<>p.proowner and a.is_grantable))) then raise exception 'STOP: decision function grants'; end if;
 -- Executor: no table-wide privilege, no delete, only the listed columns.
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'REFERENCES') or (x.relname not in ('change_requests','change_items','approval_events','audit_events','conversation_messages') and has_any_column_privilege(e,x.oid,'SELECT,INSERT,UPDATE')) or has_table_privilege(q,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(q,x.oid,'INSERT,UPDATE,REFERENCES') or (x.relname not in ('conversation_messages','change_requests','audit_events') and has_any_column_privilege(q,x.oid,'SELECT')) or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: excessive decision grants'; end if;
 if exists(select 1 from pg_attribute a join pg_class x on x.oid=a.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and a.attnum>0 and not a.attisdropped and (
   (has_column_privilege(e,x.oid,a.attnum,'SELECT') and not ((x.relname='change_requests' and a.attname in ('client_id','id','status','version')) or (x.relname='change_items' and a.attname in ('client_id','id','change_request_id','status')) or (x.relname='audit_events' and a.attname in ('client_id','action','target_type','target_id','correlation_id','result')) or (x.relname='conversation_messages' and a.attname in ('client_id','id','conversation_id','role','intent'))))
   or (has_column_privilege(e,x.oid,a.attnum,'UPDATE') and not ((x.relname='change_requests' and a.attname in ('status','version','updated_at')) or (x.relname='change_items' and a.attname='status')))
   or (has_column_privilege(e,x.oid,a.attnum,'INSERT') and not ((x.relname='approval_events' and a.attname in ('client_id','change_item_id','actor_user_id','decision','effective_role','reason','idempotency_key')) or (x.relname='audit_events' and a.attname in ('client_id','actor_user_id','action','target_type','target_id','correlation_id','result','metadata'))))
   or (x.relname='audit_events' and has_column_privilege(q,x.oid,a.attnum,'SELECT') and a.attname not in ('client_id','action','target_type','target_id','result')))) then raise exception 'STOP: excessive decision column grants'; end if;
 if (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)] and p.polname in ('review_decision_read','review_decision_update','review_decision_insert'))<>8 or (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=q)] and p.polname='review_queue_resolution_read')<>1 or not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.review_decision_once_idx') and indisunique and indisvalid and indisready) then raise exception 'STOP: decision policies'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  -- Privileged synthetic fixture only, rolled back below; checks the functions through executor membership.
  insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(cv,c,actor,'auto');
  insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent,created_at) values(u,c,cv,1,'user','verification','learning',t),(m1,c,cv,2,'user','verification','review_overflow',t),(m2,c,cv,3,'user','verification','review_overflow',t);
  insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,version) values(r1,c,cv,u,actor,'draft',3),(r2,c,cv,u,actor,'conflict',1),(r3,c,cv,u,actor,'approved',1);
  insert into ai_knowledge.change_items(client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(c,r1,'entry','create','{"verification":true}','staff','admin','draft',gen_random_uuid()),(c,r1,'entry','create','{"verification":true}','staff','admin','pending',gen_random_uuid()),(c,r2,'entry','create','{"verification":true}','staff','admin','approved',gen_random_uuid());
  if ai_knowledge.decide_review_v1(c||'_other','proposal',r1,3,actor,k1,null)->>'status' is distinct from 'invalid' or ai_knowledge.decide_review_v1(c,'proposal',r1,null,actor,k1,null)->>'status' is distinct from 'invalid' or ai_knowledge.decide_review_v1(c,'overflow',m1,1,actor,k1,null)->>'status' is distinct from 'invalid' or ai_knowledge.decide_review_v1(c,'overflow',m1,null,actor,k1,'note')->>'status' is distinct from 'invalid' or ai_knowledge.decide_review_v1(c,'proposal',r1,3,actor,k1,' padded')->>'status' is distinct from 'invalid' or ai_knowledge.decide_review_v1(c,'proposal',r1,3,null,k1,null)->>'status' is distinct from 'invalid' or ai_knowledge.decide_review_v1(c,'proposal',r1,3,actor,k1,repeat('x',501))->>'status' is distinct from 'invalid' then raise exception 'STOP: invalid decision accepted'; end if;
  if ai_knowledge.decide_review_v1(c,'proposal',r1,2,actor,k1,null)->>'status' is distinct from 'stale' or ai_knowledge.decide_review_v1(c,'proposal',r3,1,actor,k1,null)->>'status' is distinct from 'not_found' or ai_knowledge.decide_review_v1(c,'proposal',u,1,actor,k1,null)->>'status' is distinct from 'not_found' or ai_knowledge.decide_review_v1(c,'proposal',r2,1,actor,k1,null)->>'status' is distinct from 'invalid' or ai_knowledge.decide_review_v1(c,'overflow',u,null,actor,k1,null)->>'status' is distinct from 'not_found' then raise exception 'STOP: decision state checks'; end if;
  if ai_knowledge.decide_review_v1(c,'proposal',r1,3,actor,k1,'검증 사유') is distinct from '{"status":"ok","result":"rejected","requestVersion":"4"}'::jsonb or ai_knowledge.decide_review_v1(c,'proposal',r1,3,actor,k1,'검증 사유') is distinct from '{"status":"ok","result":"already_done"}'::jsonb or ai_knowledge.decide_review_v1(c,'proposal',r1,4,actor,k2,null) is distinct from '{"status":"closed"}'::jsonb then raise exception 'STOP: proposal reject'; end if;
  if ai_knowledge.decide_review_v1(c,'overflow',m1,null,actor,k3,null) is distinct from '{"status":"ok","result":"resolved"}'::jsonb or ai_knowledge.decide_review_v1(c,'overflow',m1,null,actor,k3,null) is distinct from '{"status":"ok","result":"already_done"}'::jsonb or ai_knowledge.decide_review_v1(c,'overflow',m1,null,actor,k2,null) is distinct from '{"status":"closed"}'::jsonb then raise exception 'STOP: overflow resolve'; end if;
  if (select array_agg(x.review_id) from ai_knowledge.read_review_queue_v2(c,'overflow',null,null,50) x) is distinct from array[m2] or (select count(*) from ai_knowledge.read_review_queue_v1(c,'overflow',null,null,50))<>2 or (select array_agg(x.review_id) from ai_knowledge.read_review_queue_v2(c,'proposal',null,null,50) x) is distinct from array[r2] or exists(select 1 from ai_knowledge.read_review_queue_v2(c||'_other','overflow',null,null,50)) then raise exception 'STOP: queue v2'; end if;
  if (select status||':'||version from ai_knowledge.change_requests where id=r1) is distinct from 'rejected:4' or (select count(*) from ai_knowledge.change_items where change_request_id=r1 and status='rejected')<>2 or (select count(*) from ai_knowledge.approval_events a join ai_knowledge.change_items i on i.id=a.change_item_id where i.change_request_id=r1 and a.decision='reject' and a.effective_role='platform_admin' and a.actor_user_id=actor and a.reason='검증 사유' and a.idempotency_key=md5('review-decision:v1:'||k1::text||':'||i.id::text)::uuid)<>2 or (select status||':'||version from ai_knowledge.change_requests where id=r2) is distinct from 'conflict:1' or (select count(*) from ai_knowledge.audit_events where correlation_id in (k1,k3) and actor_user_id=actor and result='success')<>2 or (select intent||':'||content from ai_knowledge.conversation_messages where id=m1) is distinct from 'review_overflow:verification' then raise exception 'STOP: decision side effects'; end if;
  raise exception 'intentional review decision rollback' using errcode='P0611';
 exception when sqlstate 'P0611' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or exists(select 1 from ai_knowledge.audit_events where action in ('review.proposal.reject','review.overflow.resolve')) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: decision fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06D-1 SQL PASS' as result,1 as verified_decision_rpc,1 as verified_queue_v2,0 as persistent_fixture_rows;
