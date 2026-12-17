-- STEP 06A | __CLIENT_ID__ | root-server review queue metadata only, not approval.
-- Install while service requests are idle. No credentials, approval or permanent fixture data.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_review_exec'; w text:=c||'_conv_write';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname='review_queue_metadata_read') or to_regclass('ai_knowledge.review_queue_requests_idx') is not null or to_regclass('ai_knowledge.review_queue_overflow_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 if not exists(select 1 from pg_constraint q where q.conrelid='ai_knowledge.conversation_messages'::regclass and q.conname='conversation_message_intent_check' and q.convalidated and position('review_overflow' in pg_get_constraintdef(q.oid))>0) or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and p.prosecdef and r.rolname=c||'_conv_exec' and has_function_privilege(w,p.oid,'EXECUTE')) then raise exception 'STOP: previous review storage required'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: existing writer direct access'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.conversations,ai_knowledge.conversation_messages,ai_knowledge.change_requests in share row exclusive mode;
 -- Current installation is pre-review. Do not reset or overwrite existing review work.
 if exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.conversation_messages where intent='review_overflow') then raise exception 'STOP: existing review data requires migration review'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 execute format('create policy review_queue_metadata_read on ai_knowledge.change_requests for select to %I using(client_id=%L and status in (''draft'',''pending'',''conflict''))',e,c);
 execute format('create policy review_queue_metadata_read on ai_knowledge.conversation_messages for select to %I using(client_id=%L and role=''user'' and intent=''review_overflow'')',e,c);
end; $$;
grant select(client_id,id,conversation_id,source_message_id,status,version,created_at) on ai_knowledge.change_requests to __CLIENT_ID___review_exec;
grant select(client_id,id,conversation_id,role,intent,created_at) on ai_knowledge.conversation_messages to __CLIENT_ID___review_exec;
create index review_queue_requests_idx on ai_knowledge.change_requests(client_id,created_at desc,id desc) where status in ('draft','pending','conflict');
create index review_queue_overflow_idx on ai_knowledge.conversation_messages(client_id,created_at desc,id desc) where role='user' and intent='review_overflow';
-- A trusted server must authorize platform root before invoking. No caller-supplied role grant.
-- Overflow is an unclassified source marker, not an approval request or proof of learning intent.
-- Separate streams, descending keyset order; no total counts, raw text or billing/actor details.
create function ai_knowledge.read_review_queue_v1(p_client text,p_kind text,p_after_at timestamptz,p_after_id uuid,p_limit integer)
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
   order by m.created_at desc,m.id desc limit p_limit;
 end if;
end; $$;
revoke all on function ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer) owner to __CLIENT_ID___review_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___review_exec;
grant execute on function ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_review_exec'; w text:=c||'_conv_write'; f regprocedure:='ai_knowledge.read_review_queue_v1(text,text,timestamptz,uuid,integer)'::regprocedure;
 actor uuid:=gen_random_uuid(); cv uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); m1 uuid:=gen_random_uuid(); m2 uuid:=gen_random_uuid(); r1 uuid:=gen_random_uuid(); r2 uuid:=gen_random_uuid(); r3 uuid:=gen_random_uuid(); rx uuid:=gen_random_uuid(); first_id uuid; expected_first uuid; expected_second uuid; t timestamptz:='2020-01-02T00:00:00Z'; older timestamptz:='2020-01-01T00:00:00Z'; before_rows jsonb; after_rows jsonb;
begin
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname=e) or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) then raise exception 'STOP: unsafe review executor'; end if;
 if not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=f and a.rolname=e and p.prosecdef and p.provolatile='s' and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) q(x)))) or not has_function_privilege(w,f,'EXECUTE') or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid=f and a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (a.grantee<>p.proowner and a.is_grantable))) then raise exception 'STOP: review function grants'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (has_table_privilege(e,x.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'INSERT,UPDATE,REFERENCES') or has_table_privilege(e,x.oid,'SELECT') or (x.relname not in ('conversation_messages','change_requests') and has_any_column_privilege(e,x.oid,'SELECT')) or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) or exists(select 1 from pg_attribute a join pg_class x on x.oid=a.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and a.attnum>0 and not a.attisdropped and ((x.relname='conversation_messages' and a.attname not in ('client_id','id','conversation_id','role','intent','created_at')) or (x.relname='change_requests' and a.attname not in ('client_id','id','conversation_id','source_message_id','status','version','created_at'))) and has_column_privilege(e,x.oid,a.attnum,'SELECT')) or has_column_privilege(e,'ai_knowledge.conversation_messages','content','SELECT') or has_column_privilege(e,'ai_knowledge.conversation_messages','billing_request_id','SELECT') or has_column_privilege(e,'ai_knowledge.change_requests','proposed_by','SELECT') or has_column_privilege(e,'ai_knowledge.change_requests','structure_billing_request_id','SELECT') then raise exception 'STOP: excessive review metadata grants'; end if;
 if (select count(*) from pg_index where indexrelid in(to_regclass('ai_knowledge.review_queue_requests_idx'),to_regclass('ai_knowledge.review_queue_overflow_idx')) and indisvalid and indisready)<>2 then raise exception 'STOP: review indexes'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  -- Privileged synthetic metadata fixture only; not a runtime draft or approval test.
  insert into ai_knowledge.conversations(id,client_id,actor_user_id,mode) values(cv,c,actor,'auto');
  insert into ai_knowledge.conversation_messages(id,client_id,conversation_id,seq,role,content,intent,created_at) values(u,c,cv,1,'user','verification','learning',t),(m1,c,cv,2,'user','verification','review_overflow',t),(m2,c,cv,3,'user','verification','review_overflow',t);
  insert into ai_knowledge.change_requests(id,client_id,conversation_id,source_message_id,proposed_by,status,version,created_at) values(r1,c,cv,u,actor,'draft',1,t),(r2,c,cv,u,actor,'conflict',2,t),(r3,c,cv,null,actor,'pending',3,older),(rx,c,cv,null,actor,'approved',4,t);
  expected_first:=greatest(r1,r2);expected_second:=least(r1,r2);
  if (select count(*) from ai_knowledge.read_review_queue_v1(c,'proposal',null,null,50))<>3 or (select count(*) from ai_knowledge.read_review_queue_v1(c,'overflow',null,null,50))<>2 then raise exception 'STOP: review kind/status isolation'; end if;
  select q.review_id into first_id from ai_knowledge.read_review_queue_v1(c,'proposal',null,null,1) q;
  if first_id is distinct from expected_first or (select array_agg(q.review_id) from ai_knowledge.read_review_queue_v1(c,'proposal',t,first_id,50) q) is distinct from array[expected_second,r3] then raise exception 'STOP: proposal keyset'; end if;
  if (select array_agg(q.review_id) from ai_knowledge.read_review_queue_v1(c,'overflow',null,null,50) q) is distinct from array[greatest(m1,m2),least(m1,m2)] or (select q.review_id from ai_knowledge.read_review_queue_v1(c,'overflow',t,greatest(m1,m2),1) q) is distinct from least(m1,m2) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'overflow',t,least(m1,m2),50)) then raise exception 'STOP: overflow keyset'; end if;
  if not exists(select 1 from ai_knowledge.read_review_queue_v1(c,'proposal',null,null,50) q where q.review_id=r2 and q.review_status='conflict' and q.request_version=2 and q.source_message_id=u and q.conversation_id=cv) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'overflow',null,null,50) q where q.review_status<>'review_overflow' or q.request_version is not null or q.source_message_id is distinct from q.review_id or q.conversation_id is distinct from cv) then raise exception 'STOP: metadata contract'; end if;
  if exists(select 1 from ai_knowledge.read_review_queue_v1(c||'_other','proposal',null,null,50)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'unknown',null,null,50)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,null,null,null,50)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'proposal',t,null,50)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'proposal',null,r1,50)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'proposal','infinity'::timestamptz,r1,50)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'proposal',null,null,51)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'overflow',null,null,null)) then raise exception 'STOP: invalid review query accepted'; end if;
  raise exception 'intentional review metadata rollback' using errcode='P0601';
 exception when sqlstate 'P0601' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'proposal',null,null,50)) or exists(select 1 from ai_knowledge.read_review_queue_v1(c,'overflow',null,null,50)) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: review fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06A SQL PASS' as result,1 as verified_review_queue_rpc,0 as persistent_fixture_rows;
