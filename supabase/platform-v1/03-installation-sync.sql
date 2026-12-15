-- STEP 04-02B-2B SYNC | central hollobiz-web ONLY | rendered locally; contains sensitive SCRAM verifier
-- Stop app instances first. Existing installation history/checksums, billing, budgets, knowledge and activation unchanged.
begin isolation level read committed;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
begin
 if to_regclass('platform.clients') is null or to_regclass('platform.platform_admins') is null or to_regclass('platform.audit_events') is null or to_regclass('platform.client_schema_installations') is null
 or to_regprocedure('public.hollobiz_client_registry_v1(text,text,text)') is null or to_regprocedure('public.check_current_signup_session()') is null
 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz' and schema_version=1)
 or (select count(*) from ai_knowledge.tenant_identity)<>1
 or (select count(*) from platform.clients where id in ('hollobiz','cheongmaek') and status in ('provisioning','active'))<>2
 or (select count(*) from pg_class where oid in ('platform.clients'::regclass,'platform.platform_admins'::regclass,'platform.audit_events'::regclass,'platform.client_schema_installations'::regclass) and relrowsecurity)<>4
 or to_regclass('platform.client_installation_checks') is not null or to_regprocedure('platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)') is not null
 or exists(select 1 from pg_roles where rolname in ('hollobiz_install_sync_writer','hollobiz_install_sync_executor')) then raise exception 'STOP: wrong project, baseline or already installed'; end if;
end; $$;
create role hollobiz_install_sync_writer nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role hollobiz_install_sync_executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$ begin execute format('grant hollobiz_install_sync_executor to %I',current_user); end; $$;
create table platform.client_installation_checks (
 client_id text primary key references platform.clients(id),
 checked_at timestamptz not null, actor_user_id uuid not null references auth.users(id),
 billing boolean not null, knowledge boolean not null check(not knowledge or billing), budget_manager boolean not null,
 model boolean not null, supabase_configured boolean not null
);
alter table platform.client_installation_checks enable row level security;
revoke all on platform.client_installation_checks from public,anon,authenticated,service_role;
grant usage on schema platform to hollobiz_install_sync_writer;
grant usage,create on schema platform to hollobiz_install_sync_executor;
grant select(id,status) on platform.clients to hollobiz_install_sync_executor;
grant select(user_id,status) on platform.platform_admins to hollobiz_install_sync_executor;
grant select,insert,update on platform.client_installation_checks to hollobiz_install_sync_executor;
grant insert(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) on platform.audit_events to hollobiz_install_sync_executor;
create policy install_sync_clients_read on platform.clients for select to hollobiz_install_sync_executor using(id in ('hollobiz','cheongmaek'));
create policy install_sync_admin_read on platform.platform_admins for select to hollobiz_install_sync_executor using(status='active');
create policy install_sync_check_read on platform.client_installation_checks for select to hollobiz_install_sync_executor using(client_id in ('hollobiz','cheongmaek'));
create policy install_sync_check_insert on platform.client_installation_checks for insert to hollobiz_install_sync_executor with check(client_id in ('hollobiz','cheongmaek'));
create policy install_sync_check_update on platform.client_installation_checks for update to hollobiz_install_sync_executor using(client_id in ('hollobiz','cheongmaek')) with check(client_id in ('hollobiz','cheongmaek'));
create policy install_sync_audit_insert on platform.audit_events for insert to hollobiz_install_sync_executor with check(target_client_id in ('hollobiz','cheongmaek') and action='client.installation_checked' and target_type='client' and target_id=target_client_id);
-- Callable only by the dedicated server role. Browser RPC cannot submit verification results.
create function platform.record_installation_check_v1(p_client text,p_actor uuid,p_checked_at timestamptz,p_billing boolean,p_knowledge boolean,p_budget_manager boolean,p_model boolean,p_supabase_configured boolean) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
begin
 if p_client is null or p_client not in ('hollobiz','cheongmaek') or p_actor is null or p_checked_at is null or not isfinite(p_checked_at)
 or p_checked_at<clock_timestamp()-interval '5 minutes' or p_checked_at>clock_timestamp()+interval '30 seconds'
 or p_billing is null or p_knowledge is null or p_budget_manager is null or p_model is null or p_supabase_configured is null or (p_knowledge and not p_billing) then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from platform.platform_admins where user_id=p_actor and status='active') then return 'UNAUTHORIZED'; end if;
 if not exists(select 1 from platform.clients where id=p_client and status in ('provisioning','active')) then return 'CLIENT_NOT_READY'; end if;
 insert into platform.client_installation_checks as c(client_id,checked_at,actor_user_id,billing,knowledge,budget_manager,model,supabase_configured)
 values(p_client,p_checked_at,p_actor,p_billing,p_knowledge,p_budget_manager,p_model,p_supabase_configured)
 on conflict(client_id) do update set checked_at=excluded.checked_at,actor_user_id=excluded.actor_user_id,billing=excluded.billing,knowledge=excluded.knowledge,budget_manager=excluded.budget_manager,model=excluded.model,supabase_configured=excluded.supabase_configured
 where c.checked_at<excluded.checked_at;
 if not found then return 'STALE_CHECK'; end if;
 insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata)
 values(p_actor,p_client,'client.installation_checked','client',p_client,case when p_billing and p_knowledge and p_budget_manager and p_model and p_supabase_configured then 'success' else 'failed' end,gen_random_uuid(),jsonb_build_object('checkedAt',p_checked_at,'billing',p_billing,'knowledge',p_knowledge,'budgetManager',p_budget_manager,'model',p_model,'supabaseConfigured',p_supabase_configured));
 return 'OK';
end; $$;
revoke all on function platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean) from public,anon,authenticated,service_role;
grant execute on function platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean) to hollobiz_install_sync_writer;
alter function platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean) owner to hollobiz_install_sync_executor;
revoke create on schema platform from hollobiz_install_sync_executor;
alter role hollobiz_install_sync_writer login password '__SCRAM_VERIFIER__';

-- Preserve existing registry auth/actions and only add read-only last_check metadata.
create or replace function public.hollobiz_client_registry_v1(p_action text,p_client_id text,p_display_name text) returns jsonb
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
 select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'display_name',c.display_name,'status',c.status,'last_check',(select jsonb_build_object('clientId',v.client_id,'checkedAt',v.checked_at,'billing',v.billing,'knowledge',v.knowledge,'budgetManager',v.budget_manager,'model',v.model,'supabaseConfigured',v.supabase_configured) from platform.client_installation_checks v where v.client_id=c.id),'installations',coalesce((select jsonb_agg(jsonb_build_object('component',i.component,'state',i.state,'schema_version',i.schema_version) order by i.component) from platform.client_schema_installations i where i.client_id=c.id),'[]'::jsonb)) order by c.created_at,c.id),'[]'::jsonb) into v_clients from platform.clients c;
 return jsonb_build_object('ok',true,'clients',v_clients);
end; $$;
revoke all on function public.hollobiz_client_registry_v1(text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.hollobiz_client_registry_v1(text,text,text) to authenticated;

-- Validate grants and rollback the synthetic audit + verification writes. No tenant requests or budgets touched.
do $$
declare actor uuid; stamp timestamptz:=clock_timestamp(); r record; f regprocedure:='platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)'::regprocedure; orig jsonb;
begin
 select user_id into strict actor from platform.platform_admins where status='active';
 select jsonb_agg(to_jsonb(i) order by client_id,component) into orig from platform.client_schema_installations i;
 if not has_function_privilege('hollobiz_install_sync_writer',f,'EXECUTE') or has_schema_privilege('hollobiz_install_sync_writer','platform','CREATE') or has_schema_privilege('hollobiz_install_sync_executor','platform','CREATE')
 or exists(select 1 from pg_auth_members m join pg_roles p on p.oid=m.member where p.rolname in ('hollobiz_install_sync_writer','hollobiz_install_sync_executor'))
 or not exists(select 1 from pg_proc p join pg_roles pr on pr.oid=p.proowner where p.oid=f and p.prosecdef and pr.rolname='hollobiz_install_sync_executor' and not pr.rolcanlogin and not pr.rolbypassrls) then raise exception 'STOP: incorrect writer or owner'; end if;
 for r in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','hollobiz_billing_writer','hollobiz_billing_executor','hollobiz_budget_manager','hollobiz_budget_executor','hollobiz_install_inspector','hollobiz_install_sync_writer') loop
  if has_function_privilege(r.oid,f,'EXECUTE') is distinct from (r.rolname='hollobiz_install_sync_writer') or exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='platform' and c.relkind='r' and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: unexpected direct access'; end if;
 end loop;
 if has_any_column_privilege('hollobiz_install_sync_executor','platform.clients','INSERT,UPDATE,REFERENCES') or has_table_privilege('hollobiz_install_sync_executor','platform.clients','INSERT,UPDATE,DELETE,TRUNCATE') or has_any_column_privilege('hollobiz_install_sync_executor','platform.client_schema_installations','SELECT,INSERT,UPDATE,REFERENCES') or has_table_privilege('hollobiz_install_sync_executor','platform.client_schema_installations','SELECT,INSERT,UPDATE,DELETE,TRUNCATE') then raise exception 'STOP: executor exceeds scope'; end if;
 if exists(select 1 from pg_roles pr where pr.rolname in ('hollobiz_install_sync_writer','hollobiz_install_sync_executor') and (has_schema_privilege(pr.oid,'ai_billing','USAGE,CREATE') or has_schema_privilege(pr.oid,'ai_knowledge','USAGE,CREATE'))) then raise exception 'STOP: sync role has tenant schema access'; end if;
 begin
  if platform.record_installation_check_v1('foreign',actor,stamp,true,true,true,true,true)<>'INVALID_INPUT' or platform.record_installation_check_v1('hollobiz',gen_random_uuid(),stamp,true,true,true,true,true)<>'UNAUTHORIZED' or platform.record_installation_check_v1('hollobiz',actor,stamp,false,true,true,true,true)<>'INVALID_INPUT' then raise exception 'STOP: guard failed'; end if;
  if platform.record_installation_check_v1('hollobiz',actor,stamp,true,true,true,true,true)<>'OK' then raise exception 'STOP: save failed'; end if;
  if platform.record_installation_check_v1('hollobiz',actor,stamp,false,false,false,false,false)<>'STALE_CHECK' then raise exception 'STOP: stale guard failed'; end if;
  if not exists(select 1 from platform.client_installation_checks where client_id='hollobiz' and checked_at=stamp and billing and knowledge and actor_user_id=actor) or (select count(*) from platform.audit_events where action='client.installation_checked' and target_client_id='hollobiz')<>1 then raise exception 'STOP: audit or result missing'; end if;
  if platform.record_installation_check_v1('hollobiz',actor,stamp+interval '1 millisecond',false,false,true,false,true)<>'OK' then raise exception 'STOP: partial result failed'; end if;
  if not exists(select 1 from platform.client_installation_checks where client_id='hollobiz' and not billing and not knowledge and budget_manager and not model and supabase_configured) then raise exception 'STOP: partial result mismatch'; end if;
  raise exception 'intentional rollback' using errcode='P042C';
 exception when sqlstate 'P042C' then null;
 end;
 if exists(select 1 from platform.client_installation_checks) or exists(select 1 from platform.audit_events where action='client.installation_checked') or (select jsonb_agg(to_jsonb(i) order by client_id,component) from platform.client_schema_installations i) is distinct from orig then raise exception 'STOP: synthetic result or modified history remains'; end if;
end; $$;
commit;
notify pgrst, 'reload schema';
select 'STEP 04-02B-2B SYNC SQL PASS' as result,(select count(*) from platform.client_installation_checks) as saved_checks;
