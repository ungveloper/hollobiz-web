-- HOLLOBIZ STEP 04-02B-2C-1 | CENTRAL ONLY | no secrets
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz')
 or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)') and p.prosecdef and r.rolname='hollobiz_install_sync_executor' and not (r.rolcanlogin or r.rolbypassrls))
 or position('p_client not in' in pg_get_functiondef('platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)'::regprocedure))=0
 or not has_function_privilege('hollobiz_install_sync_writer','platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)','EXECUTE')
 then raise exception 'STOP: wrong project, baseline or already installed'; end if;
end; $$;
-- No new role/grant, no change to registry status, history or credentials.
alter policy install_sync_clients_read on platform.clients using ((status in ('provisioning','active') or (status='draft' and id not in ('hollobiz','cheongmaek'))) and id collate "C" ~ '^[a-z][a-z0-9_]{0,45}$' and left(id,3)<>'pg_');
alter policy install_sync_check_read on platform.client_installation_checks using (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))));
alter policy install_sync_check_insert on platform.client_installation_checks with check (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))));
alter policy install_sync_check_update on platform.client_installation_checks using (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek'))))) with check (exists(select 1 from platform.clients c where c.id=client_id and (c.status in ('provisioning','active') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))));
alter policy install_sync_audit_insert on platform.audit_events with check (exists(select 1 from platform.clients c where c.id=target_client_id and (c.status in ('provisioning','active') or (c.status='draft' and c.id not in ('hollobiz','cheongmaek')))) and action='client.installation_checked' and target_type='client' and target_id=target_client_id);
create or replace function platform.record_installation_check_v1(p_client text,p_actor uuid,p_checked_at timestamptz,p_billing boolean,p_knowledge boolean,p_budget_manager boolean,p_model boolean,p_supabase_configured boolean) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
begin
 if p_client is null or p_client collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_client,3)='pg_' or p_actor is null or p_checked_at is null or not isfinite(p_checked_at)
 or p_checked_at<clock_timestamp()-interval '5 minutes' or p_checked_at>clock_timestamp()+interval '30 seconds'
 or p_billing is null or p_knowledge is null or p_budget_manager is null or p_model is null or p_supabase_configured is null or (p_knowledge and not p_billing) then return 'INVALID_INPUT'; end if;
 if not exists(select 1 from platform.platform_admins where user_id=p_actor and status='active') then return 'UNAUTHORIZED'; end if;
 if not exists(select 1 from platform.clients where id=p_client and (status in ('provisioning','active') or (status='draft' and id not in ('hollobiz','cheongmaek')))) then return 'CLIENT_NOT_READY'; end if;
 insert into platform.client_installation_checks as c(client_id,checked_at,actor_user_id,billing,knowledge,budget_manager,model,supabase_configured)
 values(p_client,p_checked_at,p_actor,p_billing,p_knowledge,p_budget_manager,p_model,p_supabase_configured)
 on conflict(client_id) do update set checked_at=excluded.checked_at,actor_user_id=excluded.actor_user_id,billing=excluded.billing,knowledge=excluded.knowledge,budget_manager=excluded.budget_manager,model=excluded.model,supabase_configured=excluded.supabase_configured
 where c.checked_at<excluded.checked_at;
 if not found then return 'STALE_CHECK'; end if;
 insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata)
 values(p_actor,p_client,'client.installation_checked','client',p_client,case when p_billing and p_knowledge and p_budget_manager and p_model and p_supabase_configured then 'success' else 'failed' end,gen_random_uuid(),jsonb_build_object('checkedAt',p_checked_at,'billing',p_billing,'knowledge',p_knowledge,'budgetManager',p_budget_manager,'model',p_model,'supabaseConfigured',p_supabase_configured));
 return 'OK';
end; $$;
-- Exercise a synthetic registered draft inside a rollback-only subtransaction.
do $$
declare actor uuid; id_test text:='verify_'||replace(gen_random_uuid()::text,'-',''); stamp timestamptz:=clock_timestamp(); before_checks jsonb; before_clients jsonb; before_history jsonb; before_audit bigint;
begin
 select user_id into strict actor from platform.platform_admins where status='active';
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) into before_checks from platform.client_installation_checks c;
 select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) into before_clients from platform.clients c;
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id,component),'[]'::jsonb) into before_history from platform.client_schema_installations c;
 select count(*) into before_audit from platform.audit_events;
 if platform.record_installation_check_v1(id_test,actor,stamp,true,true,true,true,true)<>'CLIENT_NOT_READY' then raise exception 'STOP: unregistered ID accepted'; end if;
 begin
  if platform.record_installation_check_v1('hollobiz',actor,stamp,true,true,true,true,true)<>'OK' then raise exception 'STOP: legacy verification path failed'; end if;
  insert into platform.clients(id,display_name,status) values(id_test,'Rollback only verification','draft');
  if platform.record_installation_check_v1(id_test,gen_random_uuid(),stamp,true,true,true,true,true)<>'UNAUTHORIZED' or platform.record_installation_check_v1(id_test,actor,stamp,false,true,true,true,true)<>'INVALID_INPUT' then raise exception 'STOP: guard failed'; end if;
  if platform.record_installation_check_v1(id_test,actor,stamp,true,true,true,true,true)<>'OK' or platform.record_installation_check_v1(id_test,actor,stamp,false,false,false,false,false)<>'STALE_CHECK' then raise exception 'STOP: draft save or stale guard failed'; end if;
  if not exists(select 1 from platform.client_installation_checks where client_id=id_test and billing and knowledge and budget_manager and model and supabase_configured) or not exists(select 1 from platform.clients where id=id_test and status='draft') or not exists(select 1 from platform.audit_events where target_client_id=id_test and action='client.installation_checked') then raise exception 'STOP: draft result mismatch'; end if;
  raise exception 'intentional rollback' using errcode='P042D';
 exception when sqlstate 'P042D' then null;
 end;
 if before_checks is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) from platform.client_installation_checks c) or before_clients is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) from platform.clients c) or before_history is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id,component),'[]'::jsonb) from platform.client_schema_installations c) or before_audit<>(select count(*) from platform.audit_events) then raise exception 'STOP: permanent verification data changed'; end if;
 if exists(select 1 from pg_roles r where rolname in ('anon','authenticated','service_role') and has_function_privilege(r.oid,'platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)','EXECUTE')) then raise exception 'STOP: browser execution grant'; end if;
end; $$;
commit;
select 'STEP 04-02B-2C-1 SQL PASS' as result,(select count(*) from platform.client_installation_checks) as saved_checks;
