-- STEP 04-04B | CENTRAL hollobiz-web ONLY | stop all app instances.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if current_user<>'postgres' or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz' and schema_version=1)
 or (select count(*) from ai_knowledge.tenant_identity)<>1
 or (select count(*) from platform.platform_admins where status='active')<>1
 or to_regclass('platform.client_user_registrations') is not null
 or to_regclass('platform.client_login_registrations_v1') is not null
 or to_regprocedure('platform.current_client_google_identity_v1()') is null
 or to_regprocedure('platform.invalidate_client_admin_membership_v1()') is null
 or to_regprocedure('public.hollobiz_client_access_v1(boolean)') is null
 or to_regprocedure('public.hollobiz_client_signup_allowed_v1(text)') is null
 or md5(pg_get_functiondef('public.check_current_signup_session()'::regprocedure)) is distinct from '07f868bcdbe82d7227314d33f0d8de2f'
 then raise exception 'STOP: wrong project, Auth prerequisite or already applied'; end if;
end; $$;
create table platform.client_user_registrations (
 id uuid primary key default gen_random_uuid(), client_id text not null references platform.clients(id),
 email text not null check(char_length(email) between 3 and 254 and email=lower(btrim(email)) and char_length(split_part(email,'@',1))<=64 and email collate "C" ~ '^[a-z0-9_+%-]+([.][a-z0-9_+%-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$'),
 role text not null check(role in ('staff','public')), status text not null default 'pending' check(status in ('pending','inactive')),
 created_by uuid not null references auth.users(id), updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(), version bigint not null default 1 check(version>0),
 bound_user_id uuid references auth.users(id), bound_google_subject text,
 unique(client_id,email), unique(client_id,bound_user_id),
 check((bound_user_id is null and bound_google_subject is null) or (bound_user_id is not null and bound_google_subject is not null and length(bound_google_subject) between 1 and 255))
);
alter table platform.client_user_registrations enable row level security;
revoke all on platform.client_user_registrations from public,anon,authenticated,service_role,supabase_auth_admin;
create view platform.client_login_registrations_v1 with (security_invoker=true) as
 select id,client_id,email,role,status,bound_user_id,bound_google_subject,updated_by from platform.client_admin_registrations
 union all
 select id,client_id,email,role,status,bound_user_id,bound_google_subject,updated_by from platform.client_user_registrations;
revoke all on platform.client_login_registrations_v1 from public,anon,authenticated,service_role,supabase_auth_admin;
-- One email per tenant across both registration classes. Same lock as runtime and root registration writes.
create function platform.guard_client_registration_class_v1() returns trigger
language plpgsql volatile security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||new.client_id,0));
 if (tg_table_name='client_admin_registrations' and exists(select 1 from platform.client_user_registrations r where r.client_id=new.client_id and r.email=new.email))
 or (tg_table_name='client_user_registrations' and exists(select 1 from platform.client_admin_registrations r where r.client_id=new.client_id and r.email=new.email))
 then raise exception 'Registration class conflict' using errcode='23505'; end if;
 return new;
end; $$;
revoke all on function platform.guard_client_registration_class_v1() from public,anon,authenticated,service_role,supabase_auth_admin;
create trigger guard_client_admin_registration_class before insert on platform.client_admin_registrations for each row execute function platform.guard_client_registration_class_v1();
create trigger guard_client_user_registration_class before insert on platform.client_user_registrations for each row execute function platform.guard_client_registration_class_v1();
create trigger invalidate_client_user_membership_v1 after update of role,status on platform.client_user_registrations for each row execute function platform.invalidate_client_admin_membership_v1();
-- Existing Auth hook and root branch are unchanged; extend its private eligibility helper only.
create or replace function public.hollobiz_client_signup_allowed_v1(p_email text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from platform.client_login_registrations_v1 r join platform.clients c on c.id=r.client_id where r.email=p_email and r.status='pending' and r.bound_user_id is null and c.status='active')
$$;
revoke all on function public.hollobiz_client_signup_allowed_v1(text) from public,anon,authenticated,service_role,supabase_auth_admin;
grant execute on function public.hollobiz_client_signup_allowed_v1(text) to supabase_auth_admin;
create or replace function public.hollobiz_client_access_v1(p_claim boolean) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare ident record; cid text; reg record; v_rows jsonb;
begin
 if p_claim is null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 begin
  select * into strict ident from platform.current_client_google_identity_v1();
 exception when no_data_found or too_many_rows then return jsonb_build_object('ok',false,'code','UNAUTHORIZED');
 end;
 if p_claim then
  for cid in select r.client_id from platform.client_login_registrations_v1 r where r.email=ident.email and r.status='pending' order by r.client_id loop
   perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||cid,0));
   select r.id,r.bound_user_id,r.bound_google_subject,r.role,r.updated_by into reg
   from platform.client_admin_registrations r join platform.clients c on c.id=r.client_id
   where r.client_id=cid and r.email=ident.email and r.status='pending' and c.status='active' for update of r;
   if not found then
    select r.id,r.bound_user_id,r.bound_google_subject,r.role,r.updated_by into reg
    from platform.client_user_registrations r join platform.clients c on c.id=r.client_id
    where r.client_id=cid and r.email=ident.email and r.status='pending' and c.status='active' for update of r;
   end if;
   if not found then continue; end if;
   if reg.bound_user_id is null then
    -- Do not take over a membership created by another mechanism.
    if exists(select 1 from platform.client_memberships m where m.client_id=cid and m.user_id=ident.actor) then continue; end if;
    insert into platform.client_memberships(client_id,user_id,role,status,granted_by) values(cid,ident.actor,reg.role,'active',reg.updated_by);
    if reg.role in ('owner','admin') then
     update platform.client_admin_registrations set bound_user_id=ident.actor,bound_google_subject=ident.subject where id=reg.id;
    else
     update platform.client_user_registrations set bound_user_id=ident.actor,bound_google_subject=ident.subject where id=reg.id;
    end if;
    insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata)
     values(ident.actor,cid,case when reg.role in ('owner','admin') then 'client.admin_membership_bound' else 'client.user_membership_bound' end,case when reg.role in ('owner','admin') then 'client_admin_registration' else 'client_user_registration' end,reg.id::text,'success',gen_random_uuid(),jsonb_build_object('role',reg.role));
   elsif reg.bound_user_id=ident.actor and reg.bound_google_subject=ident.subject then
    update platform.client_memberships set role=reg.role,status='active',version=version+1,updated_at=clock_timestamp(),granted_by=reg.updated_by
    where client_id=cid and user_id=ident.actor and (role is distinct from reg.role or status is distinct from 'active');
    if found then
     insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata)
      values(ident.actor,cid,case when reg.role in ('owner','admin') then 'client.admin_membership_rebound' else 'client.user_membership_rebound' end,case when reg.role in ('owner','admin') then 'client_admin_registration' else 'client_user_registration' end,reg.id::text,'success',gen_random_uuid(),jsonb_build_object('role',reg.role));
    end if;
   end if;
  end loop;
 end if;
 -- Never authorize a stale membership, changed email/subject, suspended tenant or disabled registration.
 select coalesce(jsonb_agg(jsonb_build_object('clientId',c.id,'displayName',c.display_name,'role',m.role) order by c.display_name,c.id),'[]'::jsonb) into v_rows
 from platform.client_memberships m join platform.clients c on c.id=m.client_id join platform.client_login_registrations_v1 r on r.client_id=m.client_id and r.bound_user_id=m.user_id
 where m.user_id=ident.actor and m.status='active' and c.status='active' and r.status='pending' and r.email=ident.email and r.bound_google_subject=ident.subject and r.role=m.role;
 if jsonb_array_length(v_rows)=0 then return jsonb_build_object('ok',false,'code','ACCESS_DENIED'); end if;
 return jsonb_build_object('ok',true,'memberships',v_rows);
end; $$;
revoke all on function public.hollobiz_client_access_v1(boolean) from public,anon,authenticated,service_role,supabase_auth_admin;
grant execute on function public.hollobiz_client_access_v1(boolean) to authenticated;
-- Private helper: actor/email/subject come only from the verified identity wrapper. No runtime EXECUTE grant.
create function platform.manage_client_user_registration_v1(p_action text,p_client_id text,p_email text,p_role text,p_id text,p_status text,p_version text,p_actor uuid,p_actor_email text,p_subject text) returns jsonb
language plpgsql volatile security invoker set search_path='' as $$
declare v_id uuid; v_old record; v_rows jsonb;
begin
 if p_actor is null or p_actor_email is null or p_subject is null then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 if p_client_id is null or p_client_id collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_client_id,3)='pg_' then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||p_client_id,0));
 -- Membership and bound registration must agree with the live identity, role, and tenant state.
 if not exists(select 1 from platform.client_memberships m join platform.client_admin_registrations r on r.client_id=m.client_id and r.bound_user_id=m.user_id join platform.clients c on c.id=m.client_id
 where m.client_id=p_client_id and m.user_id=p_actor and m.role='owner' and m.status='active' and r.role='owner' and r.status='pending' and r.email=p_actor_email and r.bound_google_subject=p_subject and c.status='active')
 then return jsonb_build_object('ok',false,'code','ACCESS_DENIED'); end if;
 if p_action='list' then
  if p_email is not null or p_role is not null or p_id is not null or p_status is not null or p_version is not null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 elsif p_action='create' then
  if p_email is null or char_length(p_email)>254 or char_length(split_part(p_email,'@',1))>64 or p_email<>lower(btrim(p_email)) or p_email collate "C" !~ '^[a-z0-9_+%-]+([.][a-z0-9_+%-]+)*@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$' or p_role is null or p_role not in ('staff','public') or p_id is not null or p_status is not null or p_version is not null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  if exists(select 1 from platform.platform_admins a join auth.users u on u.id=a.user_id where lower(btrim(u.email))=p_email) or exists(select 1 from app_private.signup_allowlist a where a.email=p_email and a.enabled) then return jsonb_build_object('ok',false,'code','PLATFORM_ADMIN_PROTECTED'); end if;
  if exists(select 1 from platform.client_admin_registrations r where r.client_id=p_client_id and r.email=p_email) then return jsonb_build_object('ok',false,'code','REGISTRATION_EXISTS'); end if;
  insert into platform.client_user_registrations(client_id,email,role,created_by,updated_by) values(p_client_id,p_email,p_role,p_actor,p_actor) on conflict(client_id,email) do nothing returning id into v_id;
  if not found then return jsonb_build_object('ok',false,'code','REGISTRATION_EXISTS'); end if;
  insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) values(p_actor,p_client_id,'client.user_registration_created','client_user_registration',v_id::text,'success',gen_random_uuid(),jsonb_build_object('role',p_role,'status','pending','version','1'));
 elsif p_action='update' then
  if p_email is not null or p_id is null or p_id collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or p_role is null or p_role not in ('staff','public') or p_status is null or p_status not in ('pending','inactive') or p_version is null or p_version collate "C" !~ '^[1-9][0-9]{0,18}$' then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  v_id:=p_id::uuid;
  select role,status,version into v_old from platform.client_user_registrations where id=v_id and client_id=p_client_id for update;
  if not found or v_old.version::text is distinct from p_version then return jsonb_build_object('ok',false,'code','STALE_REGISTRATION'); end if;
  if p_role is distinct from v_old.role or p_status is distinct from v_old.status then
   update platform.client_user_registrations set role=p_role,status=p_status,version=version+1,updated_at=clock_timestamp(),updated_by=p_actor where id=v_id and client_id=p_client_id and version=v_old.version;
   if not found then return jsonb_build_object('ok',false,'code','STALE_REGISTRATION'); end if;
   insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) values(p_actor,p_client_id,'client.user_registration_updated','client_user_registration',v_id::text,'success',gen_random_uuid(),jsonb_build_object('previousRole',v_old.role,'role',p_role,'previousStatus',v_old.status,'status',p_status,'version',(v_old.version+1)::text));
  end if;
 else return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'clientId',r.client_id,'email',r.email,'role',r.role,'status',r.status,'version',r.version::text,'linked',r.bound_user_id is not null) order by r.email),'[]'::jsonb) into v_rows from platform.client_user_registrations r where r.client_id=p_client_id;
 return jsonb_build_object('ok',true,'clientId',p_client_id,'registrations',v_rows);
end; $$;
revoke all on function platform.manage_client_user_registration_v1(text,text,text,text,text,text,text,uuid,text,text) from public,anon,authenticated,service_role,supabase_auth_admin;
create function public.hollobiz_client_user_registrations_v1(p_action text,p_client_id text,p_email text,p_role text,p_id text,p_status text,p_version text) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare ident record;
begin
 begin select * into strict ident from platform.current_client_google_identity_v1();
 exception when no_data_found or too_many_rows then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end;
 return platform.manage_client_user_registration_v1(p_action,p_client_id,p_email,p_role,p_id,p_status,p_version,ident.actor,ident.email,ident.subject);
end; $$;
revoke all on function public.hollobiz_client_user_registrations_v1(text,text,text,text,text,text,text) from public,anon,authenticated,service_role,supabase_auth_admin;
grant execute on function public.hollobiz_client_user_registrations_v1(text,text,text,text,text,text,text) to authenticated;
-- Rollback-only synthetic probes. Use existing UUID only; do not create Auth identities or sessions.
do $$
declare actor uuid; actor_email text; cid text:='probe_'||replace(gen_random_uuid()::text,'-',''); mail text:='probe-'||replace(gen_random_uuid()::text,'-','')||'@example.invalid'; ownmail text:='owner-'||replace(gen_random_uuid()::text,'-','')||'@example.invalid'; other text:='other_'||replace(gen_random_uuid()::text,'-',''); v jsonb; rid uuid; before_clients bigint; before_admins bigint; before_members bigint; before_audit bigint; r record;
begin
 select a.user_id,lower(btrim(u.email)) into strict actor,actor_email from platform.platform_admins a join auth.users u on u.id=a.user_id where a.status='active';
 select count(*) into before_clients from platform.clients; select count(*) into before_admins from platform.client_admin_registrations; select count(*) into before_members from platform.client_memberships; select count(*) into before_audit from platform.audit_events;
 if public.hollobiz_client_user_registrations_v1('list',cid,null,null,null,null,null)->>'code' is distinct from 'UNAUTHORIZED' then raise exception 'STOP: unauthorized wrapper'; end if;
 begin
  insert into platform.clients(id,display_name,status) values(cid,'Rollback owner','active'),(other,'Rollback foreign','active');
  insert into platform.client_admin_registrations(client_id,email,role,created_by,updated_by,bound_user_id,bound_google_subject) values(cid,ownmail,'owner',actor,actor,actor,'rollback-subject');
  insert into platform.client_memberships(client_id,user_id,role,status,granted_by) values(cid,actor,'owner','active',actor);
  if platform.manage_client_user_registration_v1('list',other,null,null,null,null,null,actor,ownmail,'rollback-subject')->>'code' is distinct from 'ACCESS_DENIED' or platform.manage_client_user_registration_v1('list',cid,null,null,null,null,null,actor,ownmail,'wrong-subject')->>'code' is distinct from 'ACCESS_DENIED' then raise exception 'STOP: cross tenant or identity'; end if;
  if platform.manage_client_user_registration_v1('create',cid,mail,'admin',null,null,null,actor,ownmail,'rollback-subject')->>'code' is distinct from 'INVALID_REQUEST' or platform.manage_client_user_registration_v1('create',cid,actor_email,'staff',null,null,null,actor,ownmail,'rollback-subject')->>'code' is distinct from 'PLATFORM_ADMIN_PROTECTED' then raise exception 'STOP: protected role or root'; end if;
  if platform.manage_client_user_registration_v1('create',cid,ownmail,'staff',null,null,null,actor,ownmail,'rollback-subject')->>'code' is distinct from 'REGISTRATION_EXISTS' then raise exception 'STOP: admin conflict'; end if;
  v:=platform.manage_client_user_registration_v1('create',cid,mail,'staff',null,null,null,actor,ownmail,'rollback-subject');
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: create'; end if;
  select id into strict rid from platform.client_user_registrations where client_id=cid and email=mail;
  if not public.hollobiz_client_signup_allowed_v1(mail) then raise exception 'STOP: signup'; end if;
  begin
   insert into platform.client_admin_registrations(client_id,email,role,created_by,updated_by) values(cid,mail,'admin',actor,actor);
   raise exception 'STOP: reverse collision';
  exception when unique_violation then null; end;
  v:=platform.manage_client_user_registration_v1('update',cid,null,'public',rid::text,'inactive','1',actor,ownmail,'rollback-subject');
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: update'; end if;
  if public.hollobiz_client_signup_allowed_v1(mail) then raise exception 'STOP: inactive signup'; end if;
  if platform.manage_client_user_registration_v1('update',cid,null,'staff',rid::text,'pending','1',actor,ownmail,'rollback-subject')->>'code' is distinct from 'STALE_REGISTRATION' then raise exception 'STOP: stale CAS'; end if;
  v:=platform.manage_client_user_registration_v1('update',cid,null,'public',rid::text,'pending','2',actor,ownmail,'rollback-subject');
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: re-enable'; end if;
  if not exists(select 1 from platform.client_user_registrations where id=rid and status='pending' and version=3 and role='public') then raise exception 'STOP: row mismatch'; end if;
  if (select count(*) from platform.audit_events where target_client_id=cid and target_id=rid::text and target_type='client_user_registration')<>3 then raise exception 'STOP: audit'; end if;
  -- Prove revocation of lower membership in a distinct synthetic tenant without creating an Auth user.
  insert into platform.client_user_registrations(client_id,email,role,created_by,updated_by,bound_user_id,bound_google_subject) values(other,mail,'staff',actor,actor,actor,'rollback-subject');
  insert into platform.client_memberships(client_id,user_id,role,status,granted_by) values(other,actor,'staff','active',actor);
  update platform.client_user_registrations set status='inactive' where client_id=other;
  if not exists(select 1 from platform.client_memberships where client_id=other and user_id=actor and status='inactive' and version=2) then raise exception 'STOP: membership revocation'; end if;
  update platform.client_admin_registrations set role='admin' where client_id=cid;
  if platform.manage_client_user_registration_v1('list',cid,null,null,null,null,null,actor,ownmail,'rollback-subject')->>'code' is distinct from 'ACCESS_DENIED' then raise exception 'STOP: admin permission'; end if;
  raise exception 'intentional rollback' using errcode='P0442';
 exception when sqlstate 'P0442' then null; end;
 if before_clients<>(select count(*) from platform.clients) or before_admins<>(select count(*) from platform.client_admin_registrations) or before_members<>(select count(*) from platform.client_memberships) or before_audit<>(select count(*) from platform.audit_events) or exists(select 1 from platform.client_user_registrations) then raise exception 'STOP: probe data remains'; end if;
 for r in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','supabase_auth_admin','hollobiz_admin_registration_executor','hollobiz_billing_writer','hollobiz_budget_manager','hollobiz_install_sync_writer') loop
  if has_table_privilege(r.oid,'platform.client_user_registrations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,'platform.client_user_registrations','SELECT,INSERT,UPDATE,REFERENCES') or has_table_privilege(r.oid,'platform.client_login_registrations_v1','SELECT,INSERT,UPDATE,DELETE') or has_function_privilege(r.oid,'platform.manage_client_user_registration_v1(text,text,text,text,text,text,text,uuid,text,text)','EXECUTE') or has_function_privilege(r.oid,'public.hollobiz_client_user_registrations_v1(text,text,text,text,text,text,text)','EXECUTE') is distinct from (r.rolname='authenticated') then raise exception 'STOP: unexpected grants'; end if;
 end loop;
end; $$;
commit;
notify pgrst,'reload schema';
select 'STEP 04-04B SQL PASS' as result,(select count(*) from platform.platform_admins where status='active') as active_platform_admins,(select count(*) from platform.client_admin_registrations) as admin_registrations,(select count(*) from platform.client_user_registrations) as user_registrations,(select count(*) from platform.client_memberships) as memberships;
