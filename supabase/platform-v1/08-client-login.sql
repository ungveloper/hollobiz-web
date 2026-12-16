-- STEP 04-04A | CENTRAL hollobiz-web ONLY. No actual Auth user creation.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if current_user <> 'postgres' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz' and schema_version=1)
 or (select count(*) from platform.platform_admins where status='active')<>1 or exists(select 1 from platform.client_memberships)
 or to_regclass('platform.client_admin_registrations') is null
 or to_regprocedure('public.hollobiz_client_access_v1(boolean)') is not null
 or to_regprocedure('public.hollobiz_client_signup_allowed_v1(text)') is not null
 or md5(pg_get_functiondef('public.check_current_signup_session()'::regprocedure)) is distinct from '07f868bcdbe82d7227314d33f0d8de2f'
 or md5(pg_get_functiondef('public.hook_restrict_signup(jsonb)'::regprocedure)) is distinct from 'c793840de8aadd183d51ace6e4f6cd50'
 then raise exception 'STOP: wrong project, prior install or Auth contract changed'; end if;
end; $$;
-- Only the new registration-binding columns are changed; existing registration API retains its contract.
alter table platform.client_admin_registrations
 add column bound_user_id uuid references auth.users(id),
 add column bound_google_subject text,
 add constraint client_admin_binding_pair check ((bound_user_id is null and bound_google_subject is null) or (bound_user_id is not null and bound_google_subject is not null and length(bound_google_subject) between 1 and 255)),
 add constraint client_admin_binding_unique unique(client_id,bound_user_id);
-- The existing registration executor keeps its column-level grants and cannot write bindings.
create function public.hollobiz_client_signup_allowed_v1(p_email text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from platform.client_admin_registrations r join platform.clients c on c.id=r.client_id
  where r.email=p_email and r.status='pending' and r.bound_user_id is null and c.status='active')
$$;
revoke all on function public.hollobiz_client_signup_allowed_v1(text) from public,anon,authenticated,service_role,supabase_auth_admin;
grant execute on function public.hollobiz_client_signup_allowed_v1(text) to supabase_auth_admin;
-- Preserve the original Google/root allowlist branch and ACL. The added branch cannot grant root access.
create or replace function public.hook_restrict_signup(event jsonb) returns jsonb
language plpgsql stable set search_path='' as $$
declare user_email text; auth_provider text;
begin
 user_email:=lower(btrim(event->'user'->>'email'));
 auth_provider:=event->'user'->'app_metadata'->>'provider';
 if auth_provider is distinct from 'google' or not (
   exists(select 1 from app_private.signup_allowlist where email=user_email and enabled=true)
   or public.hollobiz_client_signup_allowed_v1(user_email)
 ) then
  return jsonb_build_object('error',jsonb_build_object('http_code',403,'message','Account registration is not permitted.'));
 end if;
 return '{}'::jsonb;
end; $$;
-- Identity derives only from the verified Auth records and JWT session. No caller email/role/tenant.
create function platform.current_client_google_identity_v1() returns table(actor uuid, email text, subject text)
language sql stable security definer set search_path='' as $$
 select u.id,lower(btrim(u.email)),i.provider_id
 from auth.users u join auth.sessions s on s.user_id=u.id
 join auth.identities i on i.user_id=u.id and i.provider='google'
 where u.id=auth.uid() and s.id::text=auth.jwt()->>'session_id'
 and s.created_at>now()-interval '8 hours' and s.created_at<=now()
 and (s.not_after is null or s.not_after>now()) and s.oauth_client_id is null
 and u.email_confirmed_at is not null and u.deleted_at is null
 and (u.banned_until is null or u.banned_until<=now()) and not u.is_anonymous
 and u.raw_app_meta_data->>'provider'='google'
 and auth.jwt()->'amr' @> '[{"method":"oauth"}]'::jsonb
 and i.identity_data->>'email_verified'='true' and lower(btrim(i.identity_data->>'email'))=lower(btrim(u.email))
 and length(i.provider_id) between 1 and 255
 and not exists(select 1 from platform.platform_admins a where a.user_id=u.id)
 and not exists(select 1 from app_private.signup_allowlist a where a.email=lower(btrim(u.email)) and a.enabled)
$$;
revoke all on function platform.current_client_google_identity_v1() from public,anon,authenticated,service_role,supabase_auth_admin;
-- Registration changes immediately invalidate the bound membership. A fresh claim is required.
create function platform.invalidate_client_admin_membership_v1() returns trigger
language plpgsql volatile security definer set search_path='' as $$
begin
 if old.bound_user_id is not null and (old.role is distinct from new.role or old.status is distinct from new.status) then
  update platform.client_memberships set status='inactive',version=version+1,updated_at=clock_timestamp()
  where client_id=old.client_id and user_id=old.bound_user_id and status='active';
 end if;
 return new;
end; $$;
revoke all on function platform.invalidate_client_admin_membership_v1() from public,anon,authenticated,service_role,supabase_auth_admin;
create trigger invalidate_client_admin_membership_v1 after update of role,status on platform.client_admin_registrations for each row execute function platform.invalidate_client_admin_membership_v1();
-- Claim only creates/updates the caller's own explicitly registered membership. Reads recheck all live conditions.
create function public.hollobiz_client_access_v1(p_claim boolean) returns jsonb
language plpgsql volatile security definer set search_path='' as $$
declare ident record; cid text; reg record; v_rows jsonb;
begin
 if p_claim is null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 begin
  select * into strict ident from platform.current_client_google_identity_v1();
 exception when no_data_found or too_many_rows then return jsonb_build_object('ok',false,'code','UNAUTHORIZED');
 end;
 if p_claim then
  for cid in select r.client_id from platform.client_admin_registrations r where r.email=ident.email and r.status='pending' order by r.client_id loop
   perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||cid,0));
   select r.id,r.bound_user_id,r.bound_google_subject,r.role,r.updated_by into reg
   from platform.client_admin_registrations r join platform.clients c on c.id=r.client_id
   where r.client_id=cid and r.email=ident.email and r.status='pending' and c.status='active' for update of r;
   if not found then continue; end if;
   if reg.bound_user_id is null then
    -- Do not take over a membership created by another mechanism.
    if exists(select 1 from platform.client_memberships m where m.client_id=cid and m.user_id=ident.actor) then continue; end if;
    insert into platform.client_memberships(client_id,user_id,role,status,granted_by) values(cid,ident.actor,reg.role,'active',reg.updated_by);
    update platform.client_admin_registrations set bound_user_id=ident.actor,bound_google_subject=ident.subject where id=reg.id;
    insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata)
     values(ident.actor,cid,'client.admin_membership_bound','client_admin_registration',reg.id::text,'success',gen_random_uuid(),jsonb_build_object('role',reg.role));
   elsif reg.bound_user_id=ident.actor and reg.bound_google_subject=ident.subject then
    update platform.client_memberships set role=reg.role,status='active',version=version+1,updated_at=clock_timestamp(),granted_by=reg.updated_by
    where client_id=cid and user_id=ident.actor and (role is distinct from reg.role or status is distinct from 'active');
    if found then
     insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata)
      values(ident.actor,cid,'client.admin_membership_rebound','client_admin_registration',reg.id::text,'success',gen_random_uuid(),jsonb_build_object('role',reg.role));
    end if;
   end if;
  end loop;
 end if;
 -- Never authorize a stale membership, changed email/subject, suspended tenant or disabled registration.
 select coalesce(jsonb_agg(jsonb_build_object('clientId',c.id,'displayName',c.display_name,'role',m.role) order by c.display_name,c.id),'[]'::jsonb) into v_rows
 from platform.client_memberships m join platform.clients c on c.id=m.client_id join platform.client_admin_registrations r on r.client_id=m.client_id and r.bound_user_id=m.user_id
 where m.user_id=ident.actor and m.status='active' and c.status='active' and r.status='pending' and r.email=ident.email and r.bound_google_subject=ident.subject and r.role=m.role;
 if jsonb_array_length(v_rows)=0 then return jsonb_build_object('ok',false,'code','ACCESS_DENIED'); end if;
 return jsonb_build_object('ok',true,'memberships',v_rows);
end; $$;
revoke all on function public.hollobiz_client_access_v1(boolean) from public,anon,authenticated,service_role,supabase_auth_admin;
grant execute on function public.hollobiz_client_access_v1(boolean) to authenticated;
-- Rollback-only: preserve root check, existing data and grants. No Auth users/sessions are inserted.
do $$
declare root_id uuid; root_email text; cid text:='probe_'||replace(gen_random_uuid()::text,'-',''); mail text:='probe-'||replace(gen_random_uuid()::text,'-','')||'@example.invalid'; reg_id uuid; ev jsonb; old_clients bigint; old_regs bigint; old_members bigint; old_audit bigint;
begin
 select a.user_id,lower(btrim(u.email)) into strict root_id,root_email from platform.platform_admins a join auth.users u on u.id=a.user_id where a.status='active';
 if md5(pg_get_functiondef('public.check_current_signup_session()'::regprocedure)) is distinct from '07f868bcdbe82d7227314d33f0d8de2f' then raise exception 'STOP: root session changed'; end if;
 if public.hollobiz_client_access_v1(false)->>'code' is distinct from 'UNAUTHORIZED' or public.hollobiz_client_access_v1(true)->>'code' is distinct from 'UNAUTHORIZED' then raise exception 'STOP: anonymous access'; end if;
 ev:=jsonb_build_object('user',jsonb_build_object('email',root_email,'app_metadata',jsonb_build_object('provider','google')));
 if public.hook_restrict_signup(ev) is distinct from '{}'::jsonb then raise exception 'STOP: root signup changed'; end if;
 select count(*) into old_clients from platform.clients; select count(*) into old_regs from platform.client_admin_registrations; select count(*) into old_members from platform.client_memberships; select count(*) into old_audit from platform.audit_events;
 begin
  insert into platform.clients(id,display_name,status) values(cid,'Rollback only','draft');
  insert into platform.client_admin_registrations(client_id,email,role,created_by,updated_by) values(cid,mail,'owner',root_id,root_id) returning id into reg_id;
  ev:=jsonb_build_object('user',jsonb_build_object('email',mail,'app_metadata',jsonb_build_object('provider','google')));
  if public.hollobiz_client_signup_allowed_v1(mail) or public.hook_restrict_signup(ev)#>>'{error,http_code}' is distinct from '403' then raise exception 'STOP: draft signup'; end if;
  update platform.clients set status='active' where id=cid;
  if public.hook_restrict_signup(ev) is distinct from '{}'::jsonb then raise exception 'STOP: eligible signup'; end if;
  if public.hook_restrict_signup(jsonb_set(ev,'{user,app_metadata,provider}','"email"'))#>>'{error,http_code}' is distinct from '403' then raise exception 'STOP: wrong provider'; end if;
  -- Synthetic binding only, using existing root UUID without creating an Auth account; never commits.
  insert into platform.client_memberships(client_id,user_id,role,status,granted_by) values(cid,root_id,'owner','active',root_id);
  update platform.client_admin_registrations set bound_user_id=root_id,bound_google_subject='rollback-only' where id=reg_id;
  if public.hollobiz_client_signup_allowed_v1(mail) then raise exception 'STOP: bound email signup'; end if;
  update platform.client_admin_registrations set status='inactive' where id=reg_id;
  if not exists(select 1 from platform.client_memberships where client_id=cid and user_id=root_id and status='inactive' and version=2) then raise exception 'STOP: revocation'; end if;
  raise exception 'intentional rollback' using errcode='P0441';
 exception when sqlstate 'P0441' then null;
 end;
 if old_clients<>(select count(*) from platform.clients) or old_regs<>(select count(*) from platform.client_admin_registrations) or old_members<>(select count(*) from platform.client_memberships) or old_audit<>(select count(*) from platform.audit_events) then raise exception 'STOP: probe data remains'; end if;
 if has_function_privilege('anon','public.hollobiz_client_access_v1(boolean)','EXECUTE') or has_function_privilege('service_role','public.hollobiz_client_access_v1(boolean)','EXECUTE') or not has_function_privilege('authenticated','public.hollobiz_client_access_v1(boolean)','EXECUTE')
 or has_function_privilege('authenticated','public.hollobiz_client_signup_allowed_v1(text)','EXECUTE') or not has_function_privilege('supabase_auth_admin','public.hollobiz_client_signup_allowed_v1(text)','EXECUTE')
 or has_column_privilege('hollobiz_admin_registration_executor','platform.client_admin_registrations','bound_user_id','UPDATE') or has_column_privilege('authenticated','platform.client_admin_registrations','bound_user_id','UPDATE') then raise exception 'STOP: unexpected grants'; end if;
end; $$;
commit;
notify pgrst,'reload schema';
select 'STEP 04-04A SQL PASS' as result,(select count(*) from platform.platform_admins where status='active') as active_platform_admins,(select count(*) from platform.client_admin_registrations) as registrations,(select count(*) from platform.client_memberships) as memberships;
