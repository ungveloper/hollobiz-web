-- STEP 04-02B-1 | central hollobiz-web ONLY. Render __ADMIN_EMAIL_HEX__ locally.
-- Existing billing, Auth, knowledge and runtime client selector are untouched.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local search_path = pg_catalog, pg_temp;
do $$
declare v_admin uuid; v_count bigint; v_email text := convert_from(decode('__ADMIN_EMAIL_HEX__','hex'),'UTF8');
begin
 if to_regclass('platform.clients') is null or to_regclass('platform.platform_admins') is null or to_regclass('platform.client_schema_installations') is null or to_regclass('platform.audit_events') is null or to_regprocedure('public.check_current_signup_session()') is null then raise exception 'STOP: central installation missing'; end if;
 if not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz' and schema_version=1) or not exists(select 1 from platform.clients where id='hollobiz') or not exists(select 1 from platform.clients where id='cheongmaek') then raise exception 'STOP: wrong project or registry missing'; end if;
 if (select count(*) from platform.clients)<>2 or (select count(*) from platform.client_schema_installations)<>4 then raise exception 'STOP: central registry baseline changed'; end if;
 if to_regprocedure('public.hollobiz_client_registry_v1(text,text,text)') is not null or to_regprocedure('platform.register_client_draft_v1(text,text,uuid)') is not null or exists(select 1 from platform.platform_admins) then raise exception 'STOP: registry already configured; do not rerun'; end if;
 select count(*) into v_count from auth.users where lower(btrim(email))=v_email and email_confirmed_at is not null and not coalesce(is_anonymous,true) and raw_app_meta_data->>'provider'='google';
 if v_count<>1 then raise exception 'STOP: configured Google administrator must exist exactly once'; end if;
 select id into strict v_admin from auth.users where lower(btrim(email))=v_email and email_confirmed_at is not null and not coalesce(is_anonymous,true) and raw_app_meta_data->>'provider'='google';
 insert into platform.platform_admins(user_id,status,granted_by) values(v_admin,'active',v_admin);
end; $$;

-- Private helper: callable by the owner, never directly by runtime roles.
create function platform.register_client_draft_v1(p_id text,p_name text,p_actor uuid) returns text
language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
 if p_id is null or p_id collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_id,3)='pg_' or p_id in ('hollobiz','cheongmaek') or p_name is null or p_name<>btrim(p_name) or char_length(p_name) not between 1 and 120 or p_name ~ '[[:cntrl:]]' then return 'INVALID_REQUEST'; end if;
 if p_actor is null or not exists(select 1 from platform.platform_admins where user_id=p_actor and status='active') then return 'UNAUTHORIZED'; end if;
 insert into platform.clients(id,display_name,status) values(p_id,p_name,'draft') on conflict(id) do nothing;
 if not found then return 'CLIENT_EXISTS'; end if;
 insert into platform.client_schema_installations(client_id,component,schema_version,state,checksum) values
 (p_id,'billing',2,'prepared','8d6f14ab8b922202ace0f4957275a953ec7d0700176a5a52187cc92f7a5a8551'),
 (p_id,'knowledge',1,'prepared','91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0');
 insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id) values(p_actor,p_id,'client.draft_created','client',p_id,'success',gen_random_uuid());
 return 'OK';
end; $$;
revoke all on function platform.register_client_draft_v1(text,text,uuid) from public,anon,authenticated,service_role;

-- Public RPC has its own identity/allowlist check: cannot rely solely on Next.js API.
create function public.hollobiz_client_registry_v1(p_action text,p_client_id text,p_display_name text) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_actor uuid:=auth.uid(); v_code text; v_clients jsonb;
begin
 if v_actor is null or public.check_current_signup_session() is distinct from true or not exists(
  select 1 from platform.platform_admins a join auth.users u on u.id=a.user_id
  where a.user_id=v_actor and a.status='active' and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,true) and u.raw_app_meta_data->>'provider'='google'
 ) then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 if p_action='create' then
  v_code:=platform.register_client_draft_v1(p_client_id,p_display_name,v_actor);
  if v_code<>'OK' then return jsonb_build_object('ok',false,'code',v_code); end if;
 elsif p_action='install' then
  if p_display_name is not null or p_client_id is null or p_client_id collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_client_id,3)='pg_' or p_client_id in ('hollobiz','cheongmaek') then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  if not exists(select 1 from platform.clients where id=p_client_id and status='draft') or (select count(*) from platform.client_schema_installations where client_id=p_client_id and state='prepared' and ((component='billing' and schema_version=2 and checksum='8d6f14ab8b922202ace0f4957275a953ec7d0700176a5a52187cc92f7a5a8551') or (component='knowledge' and schema_version=1 and checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0')))<>2 then return jsonb_build_object('ok',false,'code','NOT_DRAFT'); end if;
  return jsonb_build_object('ok',true);
 elsif p_action is distinct from 'list' or p_client_id is not null or p_display_name is not null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST');
 end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'display_name',c.display_name,'status',c.status,'installations',coalesce((select jsonb_agg(jsonb_build_object('component',i.component,'state',i.state,'schema_version',i.schema_version) order by i.component) from platform.client_schema_installations i where i.client_id=c.id),'[]'::jsonb)) order by c.created_at,c.id),'[]'::jsonb) into v_clients from platform.clients c;
 return jsonb_build_object('ok',true,'clients',v_clients);
end; $$;
revoke all on function public.hollobiz_client_registry_v1(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.hollobiz_client_registry_v1(text,text,text) to authenticated;

-- Test private registration transaction, duplicate rejection and rollback; no fake user/session.
do $$
declare v_admin uuid; v_id text:='probe_'||replace(gen_random_uuid()::text,'-',''); v_role text;
begin
 select user_id into strict v_admin from platform.platform_admins where status='active';
 if platform.register_client_draft_v1('hollobiz','invalid',v_admin)<>'INVALID_REQUEST' or platform.register_client_draft_v1('pg_invalid','invalid',v_admin)<>'INVALID_REQUEST' or platform.register_client_draft_v1(v_id,'test',null)<>'UNAUTHORIZED' then raise exception 'STOP: invalid draft guard'; end if;
 begin
  if platform.register_client_draft_v1(v_id,'rollback test',v_admin)<>'OK' then raise exception 'STOP: draft insert failed'; end if;
  if not exists(select 1 from platform.clients where id=v_id and status='draft') or (select count(*) from platform.client_schema_installations where client_id=v_id and state='prepared')<>2 or (select count(*) from platform.audit_events where target_client_id=v_id and actor_user_id=v_admin and action='client.draft_created')<>1 then raise exception 'STOP: draft write failed'; end if;
  if platform.register_client_draft_v1(v_id,'duplicate',v_admin)<>'CLIENT_EXISTS' then raise exception 'STOP: duplicate accepted'; end if;
  raise exception 'intentional rollback' using errcode='P042B';
 exception when sqlstate 'P042B' then null;
 end;
 if exists(select 1 from platform.clients where id=v_id) or exists(select 1 from platform.client_schema_installations where client_id=v_id) or exists(select 1 from platform.audit_events where target_client_id=v_id) then raise exception 'STOP: test data remains'; end if;
 foreach v_role in array array['anon','authenticated','service_role','hollobiz_billing_writer','hollobiz_billing_executor'] loop
  if has_schema_privilege(v_role,'platform','USAGE,CREATE') or has_function_privilege(v_role,'platform.register_client_draft_v1(text,text,uuid)','EXECUTE') then raise exception 'STOP: private access granted'; end if;
  if has_function_privilege(v_role,'public.hollobiz_client_registry_v1(text,text,text)','EXECUTE') is distinct from (v_role='authenticated') then raise exception 'STOP: incorrect RPC grant'; end if;
 end loop;
 if not exists(select 1 from pg_proc where oid='public.hollobiz_client_registry_v1(text,text,text)'::regprocedure and prosecdef) then raise exception 'STOP: RPC security mode'; end if;
end; $$;
commit;
notify pgrst, 'reload schema';
select 'STEP 04-02B-1 SQL PASS' as result,(select count(*) from platform.clients) as clients,(select count(*) from platform.platform_admins where status='active') as active_platform_admins,(select count(*) from platform.client_schema_installations) as installations;
