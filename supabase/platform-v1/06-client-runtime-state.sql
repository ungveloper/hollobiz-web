-- STEP 04-02B-2C-3 | CENTRAL hollobiz-web ONLY. Stop all app instances.
-- No automatic activation, no tenant data, budget, or billing changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz')
 or to_regprocedure('platform.authorize_new_client_budget_v1(text,uuid,text,text,text)') is null
 or to_regprocedure('platform.client_runtime_state_v1(text,uuid)') is not null
 or to_regprocedure('platform.set_client_runtime_status_v1(text,uuid,text,text,text,text,text)') is not null
 or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)') and p.prosecdef and r.rolname='hollobiz_install_sync_executor')
 then raise exception 'STOP: wrong project, prerequisite missing, or already installed'; end if;
end; $$;
-- Re-verification while suspended is allowed; budget authorization still excludes suspended.
alter policy install_sync_clients_read on platform.clients using ((status in ('provisioning','active','suspended') or (status='draft' and id not in ('hollobiz','cheongmaek'))) and id collate "C" ~ '^[a-z][a-z0-9_]{0,45}$' and left(id,3)<>'pg_');
alter policy install_sync_check_read on platform.client_installation_checks using (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active','suspended') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))));
alter policy install_sync_check_insert on platform.client_installation_checks with check (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active','suspended') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))));
alter policy install_sync_check_update on platform.client_installation_checks using (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active','suspended') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek'))))) with check (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active','suspended') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))));
alter policy install_sync_audit_insert on platform.audit_events with check (exists(select 1 from platform.clients c where c.id=target_client_id and (c.status in ('provisioning','active','suspended') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))) and action='client.installation_checked' and target_type='client' and target_id=target_client_id);
alter policy binding_select on platform.client_connections using(client_id not in ('hollobiz','cheongmaek') and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active','suspended')));
alter policy binding_insert on platform.client_connections with check(client_id not in ('hollobiz','cheongmaek') and credential_ref=client_id and config_fingerprint is not null and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active','suspended')));
alter policy binding_update on platform.client_connections using(client_id not in ('hollobiz','cheongmaek') and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active','suspended'))) with check(client_id not in ('hollobiz','cheongmaek') and credential_ref=client_id and config_fingerprint is not null and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active','suspended')));
-- Same lock as the application admission and status transition, acquired before writing checks.
create or replace function platform.record_installation_check_v1(p_client text,p_actor uuid,p_checked_at timestamptz,p_billing boolean,p_knowledge boolean,p_budget_manager boolean,p_model boolean,p_supabase_configured boolean) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
begin
 if p_client is null or p_client collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_client,3)='pg_' or p_actor is null or p_checked_at is null or not isfinite(p_checked_at)
 or p_checked_at<clock_timestamp()-interval '5 minutes' or p_checked_at>clock_timestamp()+interval '30 seconds'
 or p_billing is null or p_knowledge is null or p_budget_manager is null or p_model is null or p_supabase_configured is null or (p_knowledge and not p_billing) then return 'INVALID_INPUT'; end if;
 perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||p_client,0));
 if not exists(select 1 from platform.platform_admins where user_id=p_actor and status='active') then return 'UNAUTHORIZED'; end if;
 if not exists(select 1 from platform.clients where id=p_client and (status in ('provisioning','active','suspended') or (status='draft' and id not in ('hollobiz','cheongmaek')))) then return 'CLIENT_NOT_READY'; end if;
 insert into platform.client_installation_checks as c(client_id,checked_at,actor_user_id,billing,knowledge,budget_manager,model,supabase_configured)
 values(p_client,p_checked_at,p_actor,p_billing,p_knowledge,p_budget_manager,p_model,p_supabase_configured)
 on conflict(client_id) do update set checked_at=excluded.checked_at,actor_user_id=excluded.actor_user_id,billing=excluded.billing,knowledge=excluded.knowledge,budget_manager=excluded.budget_manager,model=excluded.model,supabase_configured=excluded.supabase_configured
 where c.checked_at<excluded.checked_at;
 if not found then return 'STALE_CHECK'; end if;
 insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata)
 values(p_actor,p_client,'client.installation_checked','client',p_client,case when p_billing and p_knowledge and p_budget_manager and p_model and p_supabase_configured then 'success' else 'failed' end,gen_random_uuid(),jsonb_build_object('checkedAt',p_checked_at,'billing',p_billing,'knowledge',p_knowledge,'budgetManager',p_budget_manager,'model',p_model,'supabaseConfigured',p_supabase_configured));
 return 'OK';
end; $$;
grant select(version,updated_at),update(status,version,updated_at) on platform.clients to hollobiz_install_sync_executor;
create policy runtime_status_update on platform.clients for update to hollobiz_install_sync_executor using(status in ('draft','provisioning','active','suspended')) with check(status in ('active','suspended'));
create policy runtime_audit_insert on platform.audit_events for insert to hollobiz_install_sync_executor with check(target_type='client' and target_id=target_client_id and action in ('client.activated','client.suspended') and result='success' and exists(select 1 from platform.clients c where c.id=target_client_id and c.status in ('active','suspended')));
grant create on schema platform to hollobiz_install_sync_executor;
create function platform.client_runtime_state_v1(p_client text,p_actor uuid) returns text
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select c.status from platform.clients c where c.id=p_client and exists(select 1 from platform.platform_admins a where a.user_id=p_actor and a.status='active');
$$;
create function platform.set_client_runtime_status_v1(p_client text,p_actor uuid,p_expected text,p_target text,p_project text,p_model text,p_fingerprint text) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_status text; v_updated timestamptz; v_legacy boolean;
begin
 if p_client is null or p_client collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_client,3)='pg_' or p_target is null or p_target not in ('active','suspended') or p_expected is null or p_actor is null then return 'INVALID_INPUT'; end if;
 perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||p_client,0));
 if not exists(select 1 from platform.platform_admins where user_id=p_actor and status='active') then return 'UNAUTHORIZED'; end if;
 select status,updated_at into v_status,v_updated from platform.clients where id=p_client;
 v_legacy:=p_client in ('hollobiz','cheongmaek');
 if v_status is distinct from p_expected or v_status=p_target then return 'CLIENT_NOT_READY'; end if;
 if p_target='active' then
  if v_status not in ('draft','provisioning','suspended') or (v_legacy and v_status='draft') then return 'CLIENT_NOT_READY'; end if;
  if not exists(select 1 from platform.client_installation_checks v where v.client_id=p_client and v.billing and v.knowledge and v.budget_manager and v.model and v.supabase_configured and v.checked_at>=clock_timestamp()-interval '5 minutes' and (v_status<>'suspended' or v.checked_at>v_updated)) then return 'CONNECTION_REVERIFY_REQUIRED'; end if;
  if not v_legacy and not exists(select 1 from platform.client_connections b join platform.client_installation_checks v on v.client_id=b.client_id where b.client_id=p_client and b.credential_ref=p_client and b.supabase_project_ref=p_project and b.openai_model=p_model and b.config_fingerprint=p_fingerprint and b.verified_at=v.checked_at) then return 'CONNECTION_REVERIFY_REQUIRED'; end if;
  if v_legacy and (p_project is not null or p_model is not null or p_fingerprint is not null) then return 'INVALID_INPUT'; end if;
 else
  if v_status<>'active' and not(v_legacy and v_status='provisioning') then return 'CLIENT_NOT_READY'; end if;
  if p_project is not null or p_model is not null or p_fingerprint is not null then return 'INVALID_INPUT'; end if;
 end if;
 update platform.clients set status=p_target,version=version+1,updated_at=clock_timestamp() where id=p_client and status=p_expected;
 if not found then return 'CLIENT_NOT_READY'; end if;
 insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) values(p_actor,p_client,case when p_target='active' then 'client.activated' else 'client.suspended' end,'client',p_client,'success',gen_random_uuid(),jsonb_build_object('from',v_status,'to',p_target));
 return 'OK';
end; $$;
revoke all on function platform.client_runtime_state_v1(text,uuid),platform.set_client_runtime_status_v1(text,uuid,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function platform.client_runtime_state_v1(text,uuid),platform.set_client_runtime_status_v1(text,uuid,text,text,text,text,text) to hollobiz_install_sync_writer;
alter function platform.client_runtime_state_v1(text,uuid) owner to hollobiz_install_sync_executor;
alter function platform.set_client_runtime_status_v1(text,uuid,text,text,text,text,text) owner to hollobiz_install_sync_executor;
revoke create on schema platform from hollobiz_install_sync_executor;
-- Expand only the old preference client-id CHECK, never its RLS or existing rows.
-- The new FK constrains preferences to registered IDs; preferences never grant permission.
do $$ declare k record; att smallint; n integer; begin
 select attnum into strict att from pg_attribute where attrelid='public.admin_assistant_preferences'::regclass and attname='client_id' and atttypid in ('text'::regtype,'varchar'::regtype) and not attisdropped;
 if exists(select 1 from pg_policy p where p.polrelid='public.admin_assistant_preferences'::regclass and (coalesce(pg_get_expr(p.polqual,p.polrelid),'')||coalesce(pg_get_expr(p.polwithcheck,p.polrelid),'')) ~ 'hollobiz|cheongmaek') then raise exception 'STOP: unexpected preference RLS customer allowlist'; end if;
 select count(*) into n from pg_constraint where conrelid='public.admin_assistant_preferences'::regclass and contype='c' and att=any(conkey);
 if n<>1 then raise exception 'STOP: unexpected preference constraint count'; end if;
 select conname,pg_get_constraintdef(oid) as definition into strict k from pg_constraint where conrelid='public.admin_assistant_preferences'::regclass and contype='c' and conkey=array[att]::smallint[];
 if k.definition not like '%hollobiz%' or k.definition not like '%cheongmaek%' or k.definition not like '%client_id%' then raise exception 'STOP: unknown preference constraint'; end if;
 execute format('alter table public.admin_assistant_preferences drop constraint %I',k.conname);
 alter table public.admin_assistant_preferences add constraint admin_assistant_preferences_registered_client_fk foreign key(client_id) references platform.clients(id);
end; $$;
-- Tests exercise rollback-only synthetic status/binding changes; do not change actual clients.
do $$
declare actor uuid; id_test text:='verify_'||replace(gen_random_uuid()::text,'-',''); project text:=left(replace(gen_random_uuid()::text,'-',''),20); stamp timestamptz:=clock_timestamp(); fp text:=repeat('a',64); old_clients jsonb; old_checks jsonb; old_bindings jsonb; old_prefs jsonb; old_audit bigint; old_history jsonb;
begin
 select user_id into strict actor from platform.platform_admins where status='active';
 select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) into old_clients from platform.clients c;
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) into old_checks from platform.client_installation_checks c;
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) into old_bindings from platform.client_connections c;
 select coalesce(jsonb_agg(to_jsonb(c) order by user_id),'[]'::jsonb) into old_prefs from public.admin_assistant_preferences c;
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id,component),'[]'::jsonb) into old_history from platform.client_schema_installations c;
 select count(*) into old_audit from platform.audit_events;
 if platform.client_runtime_state_v1(id_test,actor) is not null or platform.client_runtime_state_v1('hollobiz',gen_random_uuid()) is not null then raise exception 'STOP: runtime authorization'; end if;
 begin
  insert into platform.clients(id,display_name,status) values(id_test,'Rollback activation','draft');
  if platform.set_client_runtime_status_v1(id_test,actor,'draft','active',project,'gpt-6.2-sol',fp)<>'CONNECTION_REVERIFY_REQUIRED' then raise exception 'STOP: unverified activation'; end if;
  if platform.bind_new_client_check_v1(id_test,actor,stamp,project,'gpt-6.2-sol',fp)<>'OK' then raise exception 'STOP: binding'; end if;
  if platform.set_client_runtime_status_v1(id_test,actor,'draft','active',project,'gpt-6.2-sol',repeat('b',64))<>'CONNECTION_REVERIFY_REQUIRED' or platform.set_client_runtime_status_v1(id_test,gen_random_uuid(),'draft','active',project,'gpt-6.2-sol',fp)<>'UNAUTHORIZED' then raise exception 'STOP: activation guard'; end if;
  if platform.set_client_runtime_status_v1(id_test,actor,'draft','active',project,'gpt-6.2-sol',fp)<>'OK' then raise exception 'STOP: activation'; end if;
  if platform.client_runtime_state_v1(id_test,actor)<>'active' then raise exception 'STOP: active state'; end if;
  if platform.set_client_runtime_status_v1(id_test,actor,'draft','active',project,'gpt-6.2-sol',fp)<>'CLIENT_NOT_READY' then raise exception 'STOP: stale state'; end if;
  if platform.set_client_runtime_status_v1(id_test,actor,'active','suspended',null,null,null)<>'OK' then raise exception 'STOP: suspension'; end if;
  if platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',fp) or platform.set_client_runtime_status_v1(id_test,actor,'suspended','active',project,'gpt-6.2-sol',fp)<>'CONNECTION_REVERIFY_REQUIRED' then raise exception 'STOP: suspended guard'; end if;
  stamp:=clock_timestamp()+interval '1 millisecond';
  if platform.bind_new_client_check_v1(id_test,actor,stamp,project,'gpt-6.2-sol',fp)<>'OK' then raise exception 'STOP: suspended reverify'; end if;
  if platform.set_client_runtime_status_v1(id_test,actor,'suspended','active',project,'gpt-6.2-sol',fp)<>'OK' then raise exception 'STOP: reactivation'; end if;
  if not platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',fp) then raise exception 'STOP: active binding'; end if;
  if (select count(*) from platform.audit_events where target_client_id=id_test and action in ('client.activated','client.suspended'))<>3 then raise exception 'STOP: audit mismatch'; end if;
  raise exception 'intentional rollback' using errcode='P0430';
 exception when sqlstate 'P0430' then null;
 end;
 if old_clients is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) from platform.clients c) or old_checks is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) from platform.client_installation_checks c) or old_bindings is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) from platform.client_connections c) or old_prefs is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by user_id),'[]'::jsonb) from public.admin_assistant_preferences c) or old_history is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id,component),'[]'::jsonb) from platform.client_schema_installations c) or old_audit<>(select count(*) from platform.audit_events) then raise exception 'STOP: persistent data changed'; end if;
 if exists(select 1 from pg_roles r where rolname in ('anon','authenticated','service_role') and (has_function_privilege(r.oid,'platform.client_runtime_state_v1(text,uuid)','EXECUTE') or has_function_privilege(r.oid,'platform.set_client_runtime_status_v1(text,uuid,text,text,text,text,text)','EXECUTE'))) or has_any_column_privilege('hollobiz_install_sync_writer','platform.clients','SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'STOP: unexpected grants'; end if;
end; $$;
commit;
select 'STEP 04-02B-2C-3 SQL PASS' as result,(select count(*) from platform.clients) as clients,(select count(*) from platform.client_installation_checks) as saved_checks,(select count(*) from platform.client_connections) as connection_count;
