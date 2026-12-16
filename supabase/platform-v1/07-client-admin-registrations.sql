-- STEP 04-03 | CENTRAL hollobiz-web ONLY | stop all app instances.
-- Registration intent only. No auth.users, signup allowlist, memberships, platform admins,
-- customer runtime state, billing, budgets, or tenant data are changed by this migration.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz' and schema_version=1)
 or to_regprocedure('platform.client_runtime_state_v1(text,uuid)') is null
 or to_regprocedure('public.check_current_signup_session()') is null
 or (select count(*) from platform.platform_admins where status='active')<>1
 or (select count(*) from pg_class where oid in ('platform.clients'::regclass,'platform.platform_admins'::regclass,'platform.client_memberships'::regclass,'platform.audit_events'::regclass) and relrowsecurity)<>4
 or to_regclass('platform.client_admin_registrations') is not null
 or to_regprocedure('public.hollobiz_client_admin_registrations_v1(text,text,text,text,text,text,text)') is not null
 or to_regprocedure('platform.manage_client_admin_registration_v1(text,text,text,text,text,text,text,uuid)') is not null
 or exists(select 1 from pg_roles where rolname='hollobiz_admin_registration_executor') then raise exception 'STOP: wrong project, missing prerequisite, or already installed'; end if;
 if not exists(select 1 from platform.platform_admins a join auth.users u on u.id=a.user_id where a.status='active' and u.email is not null and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,true) and u.raw_app_meta_data->>'provider'='google') then raise exception 'STOP: existing Google root not verified'; end if;
end; $$;
create role hollobiz_admin_registration_executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$ begin execute format('grant hollobiz_admin_registration_executor to %I',current_user); end; $$;
create table platform.client_admin_registrations (
 id uuid primary key default gen_random_uuid(),
 client_id text not null references platform.clients(id),
 email text not null check (char_length(email) between 3 and 254 and email=lower(btrim(email)) and char_length(split_part(email,'@',1))<=64 and email collate "C" ~ '^[a-z0-9_+%-]+([.][a-z0-9_+%-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'),
 role text not null check(role in ('owner','admin')),
 status text not null default 'pending' check(status in ('pending','inactive')),
 created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 version bigint not null default 1 check(version>0), unique(client_id,email)
);
alter table platform.client_admin_registrations enable row level security;
revoke all on platform.client_admin_registrations from public,anon,authenticated,service_role;
grant usage,create on schema platform to hollobiz_admin_registration_executor;
grant select(id,display_name,status) on platform.clients to hollobiz_admin_registration_executor;
grant select(user_id,status) on platform.platform_admins to hollobiz_admin_registration_executor;
grant select(id,client_id,email,role,status,version,updated_at) on platform.client_admin_registrations to hollobiz_admin_registration_executor;
grant insert(client_id,email,role,created_by,updated_by),update(role,status,updated_by,updated_at,version) on platform.client_admin_registrations to hollobiz_admin_registration_executor;
grant insert(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) on platform.audit_events to hollobiz_admin_registration_executor;
create policy admin_registration_client_read on platform.clients for select to hollobiz_admin_registration_executor using(true);
create policy admin_registration_root_read on platform.platform_admins for select to hollobiz_admin_registration_executor using(status='active');
create policy admin_registration_read on platform.client_admin_registrations for select to hollobiz_admin_registration_executor using(true);
create policy admin_registration_insert on platform.client_admin_registrations for insert to hollobiz_admin_registration_executor with check(status='pending' and version=1 and created_by=updated_by and exists(select 1 from platform.platform_admins a where a.user_id=created_by and a.status='active') and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active')));
create policy admin_registration_update on platform.client_admin_registrations for update to hollobiz_admin_registration_executor using(true) with check(exists(select 1 from platform.platform_admins a where a.user_id=updated_by and a.status='active') and (status='inactive' or exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active'))));
create policy admin_registration_audit_insert on platform.audit_events for insert to hollobiz_admin_registration_executor with check(action in ('client.admin_registration_created','client.admin_registration_updated') and target_type='client_admin_registration' and result='success' and exists(select 1 from platform.platform_admins a where a.user_id=actor_user_id and a.status='active') and exists(select 1 from platform.client_admin_registrations r where r.id::text=target_id and r.client_id=target_client_id));

-- Private executor cannot modify Auth, platform_admins, memberships, clients or tenant data.
create function platform.manage_client_admin_registration_v1(p_action text,p_client_id text,p_email text,p_role text,p_id text,p_status text,p_version text,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_id uuid; v_client text; v_old_role text; v_old_status text; v_old_version bigint; v_clients jsonb; v_rows jsonb;
begin
 if p_actor is null or not exists(select 1 from platform.platform_admins where user_id=p_actor and status='active') then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 if p_action='list' then
  if p_client_id is not null or p_email is not null or p_role is not null or p_id is not null or p_status is not null or p_version is not null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 elsif p_action='create' then
  if p_client_id is null or p_client_id collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_client_id,3)='pg_' or p_email is null or char_length(p_email)>254 or char_length(split_part(p_email,'@',1))>64 or p_email<>lower(btrim(p_email)) or p_email collate "C" !~ '^[a-z0-9_+%-]+([.][a-z0-9_+%-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$' or p_role is null or p_role not in ('owner','admin') or p_id is not null or p_status is not null or p_version is not null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||p_client_id,0));
  if not exists(select 1 from platform.clients where id=p_client_id and status in ('draft','provisioning','active')) then return jsonb_build_object('ok',false,'code','CLIENT_NOT_READY'); end if;
  insert into platform.client_admin_registrations(client_id,email,role,created_by,updated_by) values(p_client_id,p_email,p_role,p_actor,p_actor) on conflict(client_id,email) do nothing returning id into v_id;
  if not found then return jsonb_build_object('ok',false,'code','REGISTRATION_EXISTS'); end if;
  insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) values(p_actor,p_client_id,'client.admin_registration_created','client_admin_registration',v_id::text,'success',gen_random_uuid(),jsonb_build_object('role',p_role,'status','pending','version','1'));
 elsif p_action='update' then
  if p_client_id is not null or p_email is not null or p_id is null or p_id collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or p_role is null or p_role not in ('owner','admin') or p_status is null or p_status not in ('pending','inactive') or p_version is null or p_version collate "C" !~ '^[1-9][0-9]{0,18}$' then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  v_id:=p_id::uuid;
  select client_id into v_client from platform.client_admin_registrations where id=v_id;
  if not found then return jsonb_build_object('ok',false,'code','STALE_REGISTRATION'); end if;
  perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||v_client,0));
  select role,status,version into v_old_role,v_old_status,v_old_version from platform.client_admin_registrations where id=v_id and client_id=v_client for update;
  if not found or v_old_version::text is distinct from p_version then return jsonb_build_object('ok',false,'code','STALE_REGISTRATION'); end if;
  if p_status='pending' and not exists(select 1 from platform.clients where id=v_client and status in ('draft','provisioning','active')) then return jsonb_build_object('ok',false,'code','CLIENT_NOT_READY'); end if;
  if p_role is distinct from v_old_role or p_status is distinct from v_old_status then
   update platform.client_admin_registrations set role=p_role,status=p_status,version=version+1,updated_at=clock_timestamp(),updated_by=p_actor where id=v_id and version=v_old_version;
   if not found then return jsonb_build_object('ok',false,'code','STALE_REGISTRATION'); end if;
   insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) values(p_actor,v_client,'client.admin_registration_updated','client_admin_registration',v_id::text,'success',gen_random_uuid(),jsonb_build_object('previousRole',v_old_role,'role',p_role,'previousStatus',v_old_status,'status',p_status,'version',(v_old_version+1)::text));
  end if;
 else return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'displayName',c.display_name,'status',c.status) order by c.display_name,c.id),'[]'::jsonb) into v_clients from platform.clients c;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'clientId',r.client_id,'email',r.email,'role',r.role,'status',r.status,'version',r.version::text,'updatedAt',r.updated_at) order by r.client_id,r.email),'[]'::jsonb) into v_rows from platform.client_admin_registrations r;
 return jsonb_build_object('ok',true,'clients',v_clients,'registrations',v_rows);
end; $$;
revoke all on function platform.manage_client_admin_registration_v1(text,text,text,text,text,text,text,uuid) from public,anon,authenticated,service_role;
alter function platform.manage_client_admin_registration_v1(text,text,text,text,text,text,text,uuid) owner to hollobiz_admin_registration_executor;
revoke create on schema platform from hollobiz_admin_registration_executor;
do $$ begin execute format('grant execute on function platform.manage_client_admin_registration_v1(text,text,text,text,text,text,text,uuid) to %I',current_user); end; $$;

-- Match the existing registry RPC authentication boundary. Actor is derived from auth.uid(), never caller input.
create function public.hollobiz_client_admin_registrations_v1(p_action text,p_client_id text,p_email text,p_role text,p_id text,p_status text,p_version text) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_actor uuid:=auth.uid(); v_email text; v_result jsonb;
begin
 if v_actor is null or public.check_current_signup_session() is distinct from true then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 select lower(btrim(u.email)) into v_email from platform.platform_admins a join auth.users u on u.id=a.user_id where a.user_id=v_actor and a.status='active' and u.email is not null and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,true) and u.raw_app_meta_data->>'provider'='google';
 if not found then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 if p_action='create' and exists(select 1 from platform.platform_admins a join auth.users u on u.id=a.user_id where lower(btrim(u.email))=p_email) then return jsonb_build_object('ok',false,'code','PLATFORM_ADMIN_PROTECTED'); end if;
 v_result:=platform.manage_client_admin_registration_v1(p_action,p_client_id,p_email,p_role,p_id,p_status,p_version,v_actor);
 if v_result->>'ok'='true' then return v_result||jsonb_build_object('rootEmail',v_email); end if;
 return v_result;
end; $$;
revoke all on function public.hollobiz_client_admin_registrations_v1(text,text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.hollobiz_client_admin_registrations_v1(text,text,text,text,text,text,text) to authenticated;

-- Rollback-only probes: do not create Auth identities, memberships or actual invitations.
do $$
declare actor uuid; other uuid:=gen_random_uuid(); mail text:='probe-'||replace(gen_random_uuid()::text,'-','')||'@example.invalid'; cid text; probe_id text; v jsonb; old_admins jsonb; old_members jsonb; old_clients jsonb; old_audit bigint; r record;
begin
 select user_id into strict actor from platform.platform_admins where status='active';
 select id into cid from platform.clients where status in ('draft','provisioning','active') order by id limit 1;
 if cid is null then raise exception 'STOP: no eligible test customer'; end if;
 select coalesce(jsonb_agg(to_jsonb(a) order by user_id),'[]'::jsonb) into old_admins from platform.platform_admins a;
 select coalesce(jsonb_agg(to_jsonb(m) order by client_id,user_id),'[]'::jsonb) into old_members from platform.client_memberships m;
 select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) into old_clients from platform.clients c;
 select count(*) into old_audit from platform.audit_events;
 if public.hollobiz_client_admin_registrations_v1('list',null,null,null,null,null,null)->>'code' is distinct from 'UNAUTHORIZED' then raise exception 'STOP: unauthenticated RPC allowed'; end if;
 if platform.manage_client_admin_registration_v1('list',null,null,null,null,null,null,other)->>'code' is distinct from 'UNAUTHORIZED' or platform.manage_client_admin_registration_v1('create',cid,mail,'staff',null,null,null,actor)->>'code' is distinct from 'INVALID_REQUEST' or platform.manage_client_admin_registration_v1('create',cid,'bad..email@example.invalid','owner',null,null,null,actor)->>'code' is distinct from 'INVALID_REQUEST' then raise exception 'STOP: input or actor guard'; end if;
 begin
  v:=platform.manage_client_admin_registration_v1('create',cid,mail,'owner',null,null,null,actor);
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: create probe'; end if;
  select id::text into strict probe_id from platform.client_admin_registrations where client_id=cid and email=mail and status='pending' and version=1;
  if platform.manage_client_admin_registration_v1('create',cid,mail,'admin',null,null,null,actor)->>'code' is distinct from 'REGISTRATION_EXISTS' then raise exception 'STOP: duplicate accepted'; end if;
  if platform.manage_client_admin_registration_v1('update',null,null,'admin',probe_id,'inactive','1',actor)->>'ok' is distinct from 'true' then raise exception 'STOP: update probe'; end if;
  if platform.manage_client_admin_registration_v1('update',null,null,'owner',probe_id,'pending','1',actor)->>'code' is distinct from 'STALE_REGISTRATION' then raise exception 'STOP: stale write allowed'; end if;
  -- Execute the volatile update in a separate statement before reading its effects.
  v:=platform.manage_client_admin_registration_v1('update',null,null,'admin',probe_id,'pending','2',actor);
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: re-enable RPC failed (%)',coalesce(v->>'code','UNKNOWN'); end if;
  if not exists(select 1 from platform.client_admin_registrations where id=probe_id::uuid and role='admin' and status='pending' and version=3) then raise exception 'STOP: re-enable row mismatch'; end if;
  if (select count(*) from platform.audit_events where target_id=probe_id and target_type='client_admin_registration' and actor_user_id=actor and result='success')<>3 then raise exception 'STOP: audit mismatch'; end if;
  raise exception 'intentional rollback' using errcode='P0430';
 exception when sqlstate 'P0430' then null;
 end;
 if exists(select 1 from platform.client_admin_registrations) or old_admins is distinct from (select coalesce(jsonb_agg(to_jsonb(a) order by user_id),'[]'::jsonb) from platform.platform_admins a) or old_members is distinct from (select coalesce(jsonb_agg(to_jsonb(m) order by client_id,user_id),'[]'::jsonb) from platform.client_memberships m) or old_clients is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) from platform.clients c) or old_audit<>(select count(*) from platform.audit_events) then raise exception 'STOP: persistent verification data changed'; end if;
 for r in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','hollobiz_billing_writer','hollobiz_billing_executor','hollobiz_budget_manager','hollobiz_budget_executor','hollobiz_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor') loop
  if has_table_privilege(r.oid,'platform.client_admin_registrations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,'platform.client_admin_registrations','SELECT,INSERT,UPDATE,REFERENCES') or has_function_privilege(r.oid,'platform.manage_client_admin_registration_v1(text,text,text,text,text,text,text,uuid)','EXECUTE') or has_function_privilege(r.oid,'public.hollobiz_client_admin_registrations_v1(text,text,text,text,text,text,text)','EXECUTE') is distinct from (r.rolname='authenticated') then raise exception 'STOP: unintended registration grant'; end if;
 end loop;
 if has_schema_privilege('hollobiz_admin_registration_executor','platform','CREATE') or has_schema_privilege('hollobiz_admin_registration_executor','ai_billing','USAGE,CREATE') or has_schema_privilege('hollobiz_admin_registration_executor','ai_knowledge','USAGE,CREATE') or has_table_privilege('hollobiz_admin_registration_executor','platform.client_memberships','SELECT,INSERT,UPDATE,DELETE') or has_any_column_privilege('hollobiz_admin_registration_executor','platform.client_memberships','SELECT,INSERT,UPDATE,REFERENCES') or has_any_column_privilege('hollobiz_admin_registration_executor','platform.platform_admins','INSERT,UPDATE,REFERENCES') or has_table_privilege('hollobiz_admin_registration_executor','platform.platform_admins','INSERT,UPDATE,DELETE,TRUNCATE') or has_any_column_privilege('hollobiz_admin_registration_executor','platform.clients','INSERT,UPDATE,REFERENCES') or has_table_privilege('hollobiz_admin_registration_executor','platform.clients','INSERT,UPDATE,DELETE,TRUNCATE') or has_table_privilege('hollobiz_admin_registration_executor','platform.client_admin_registrations','DELETE,TRUNCATE') then raise exception 'STOP: executor exceeds scope'; end if;
end; $$;
commit;
notify pgrst,'reload schema';
select 'STEP 04-03 SQL PASS' as result,(select count(*) from platform.platform_admins where status='active') as active_platform_admins,(select count(*) from platform.client_admin_registrations) as registrations,(select count(*) from platform.client_memberships) as memberships;
