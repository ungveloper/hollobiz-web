-- HOLLOBIZ STEP 04-02B-2C-2 | CENTRAL ONLY | no secrets
-- Stop all app instances before applying. No activation or tenant data changes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz')
 or to_regclass('platform.client_connections') is null or to_regclass('platform.client_installation_checks') is null
 or not exists(select 1 from pg_class where oid='platform.client_connections'::regclass and relrowsecurity)
 or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('platform.record_installation_check_v1(text,uuid,timestamptz,boolean,boolean,boolean,boolean,boolean)') and p.prosecdef and r.rolname='hollobiz_install_sync_executor')
 or to_regprocedure('platform.bind_new_client_check_v1(text,uuid,timestamptz,text,text,text)') is not null
 or to_regprocedure('platform.authorize_new_client_budget_v1(text,uuid,text,text,text)') is not null
 then raise exception 'STOP: wrong project, baseline or already installed'; end if;
end; $$;
alter table platform.client_connections add column config_fingerprint text check(config_fingerprint ~ '^[0-9a-f]{64}$');
-- Existing rows remain untouched. No grants to browser roles or direct grants to the writer.
grant select(client_id,supabase_project_ref,supabase_url,openai_model,credential_ref,config_version,verified_at,config_fingerprint),insert(client_id,supabase_project_ref,supabase_url,openai_model,credential_ref,verified_at,config_fingerprint),update(openai_model,config_version,verified_at,updated_at,config_fingerprint) on platform.client_connections to hollobiz_install_sync_executor;
create policy binding_select on platform.client_connections for select to hollobiz_install_sync_executor using(client_id not in ('hollobiz','cheongmaek') and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active')));
create policy binding_insert on platform.client_connections for insert to hollobiz_install_sync_executor with check(client_id not in ('hollobiz','cheongmaek') and credential_ref=client_id and config_fingerprint is not null and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active')));
create policy binding_update on platform.client_connections for update to hollobiz_install_sync_executor using(client_id not in ('hollobiz','cheongmaek') and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active'))) with check(client_id not in ('hollobiz','cheongmaek') and credential_ref=client_id and config_fingerprint is not null and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active')));
grant create on schema platform to hollobiz_install_sync_executor;
create function platform.bind_new_client_check_v1(p_client text,p_actor uuid,p_checked_at timestamptz,p_project text,p_model text,p_fingerprint text) returns text
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_code text;
begin
 if p_client is null or p_client collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or left(p_client,3)='pg_' or p_client in ('hollobiz','cheongmaek') or p_project is null or p_project !~ '^[a-z0-9]{20}$' or p_model is null or p_model not in ('gpt-6.2-astra','gpt-6.2-sol','gpt-6.1-terra','gpt-6-luna') or p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' then return 'INVALID_INPUT'; end if;
 -- One transaction: a failed binding cannot commit a successful verification.
 v_code:=platform.record_installation_check_v1(p_client,p_actor,p_checked_at,true,true,true,true,true);
 if v_code<>'OK' then return v_code; end if;
 insert into platform.client_connections as c(client_id,supabase_project_ref,supabase_url,openai_model,credential_ref,verified_at,config_fingerprint)
 values(p_client,p_project,'https://'||p_project||'.supabase.co',p_model,p_client,p_checked_at,p_fingerprint)
 on conflict(client_id) do update set openai_model=excluded.openai_model,config_fingerprint=excluded.config_fingerprint,verified_at=excluded.verified_at,updated_at=clock_timestamp(),config_version=c.config_version+case when c.config_fingerprint is distinct from excluded.config_fingerprint then 1 else 0 end
 where c.supabase_project_ref=excluded.supabase_project_ref and c.credential_ref=p_client;
 if not found then raise exception 'BINDING_PROJECT_CHANGE_DENIED'; end if;
 return 'OK';
end; $$;
create function platform.authorize_new_client_budget_v1(p_client text,p_actor uuid,p_project text,p_model text,p_fingerprint text) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select coalesce(p_client not in ('hollobiz','cheongmaek') and exists(select 1 from platform.platform_admins a where a.user_id=p_actor and a.status='active') and exists(
 select 1 from platform.client_connections b join platform.clients c on c.id=b.client_id join platform.client_installation_checks v on v.client_id=b.client_id
 where b.client_id=p_client and c.status in ('draft','provisioning','active') and b.credential_ref=p_client and b.supabase_project_ref=p_project and b.openai_model=p_model and b.config_fingerprint=p_fingerprint and b.verified_at=v.checked_at
 and v.billing and v.knowledge and v.budget_manager and v.model and v.supabase_configured),false);
$$;
revoke all on function platform.bind_new_client_check_v1(text,uuid,timestamptz,text,text,text),platform.authorize_new_client_budget_v1(text,uuid,text,text,text) from public,anon,authenticated,service_role;
grant execute on function platform.bind_new_client_check_v1(text,uuid,timestamptz,text,text,text),platform.authorize_new_client_budget_v1(text,uuid,text,text,text) to hollobiz_install_sync_writer;
alter function platform.bind_new_client_check_v1(text,uuid,timestamptz,text,text,text) owner to hollobiz_install_sync_executor;
alter function platform.authorize_new_client_budget_v1(text,uuid,text,text,text) owner to hollobiz_install_sync_executor;
revoke create on schema platform from hollobiz_install_sync_executor;
-- Synthetic tests are rolled back. Preserve existing records, including historical checks.
do $$
declare actor uuid; id_test text:='verify_'||replace(gen_random_uuid()::text,'-',''); project text:=left(replace(gen_random_uuid()::text,'-',''),20); stamp timestamptz:=clock_timestamp(); a text:=repeat('a',64); b text:=repeat('b',64); before_checks jsonb; before_clients jsonb; before_connections jsonb; before_history jsonb; before_audit bigint;
begin
 select user_id into strict actor from platform.platform_admins where status='active';
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) into before_checks from platform.client_installation_checks c;
 select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) into before_clients from platform.clients c;
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) into before_connections from platform.client_connections c;
 select coalesce(jsonb_agg(to_jsonb(c) order by client_id,component),'[]'::jsonb) into before_history from platform.client_schema_installations c;
 select count(*) into before_audit from platform.audit_events;
 if platform.bind_new_client_check_v1(id_test,actor,stamp,project,'gpt-6.2-sol',a)<>'CLIENT_NOT_READY' or platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',a) then raise exception 'STOP: missing registration guard'; end if;
 begin
  insert into platform.clients(id,display_name,status) values(id_test,'Rollback binding verification','draft');
  if platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',a) or platform.bind_new_client_check_v1(id_test,gen_random_uuid(),stamp,project,'gpt-6.2-sol',a)<>'UNAUTHORIZED' then raise exception 'STOP: authorization guard'; end if;
  if platform.bind_new_client_check_v1(id_test,actor,stamp,project,'gpt-6.2-sol',a)<>'OK' then raise exception 'STOP: binding failed'; end if;
  if not platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',a) then raise exception 'STOP: bound authorization failed'; end if;
  if platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',b) or platform.authorize_new_client_budget_v1(id_test,gen_random_uuid(),project,'gpt-6.2-sol',a) or platform.bind_new_client_check_v1(id_test,actor,stamp,project,'gpt-6.2-sol',b)<>'STALE_CHECK' then raise exception 'STOP: stale or fingerprint guard'; end if;
  if platform.record_installation_check_v1(id_test,actor,stamp+interval '1 millisecond',false,false,false,false,false)<>'OK' then raise exception 'STOP: failed check could not persist'; end if;
  if platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',a) then raise exception 'STOP: failed check still authorized'; end if;
  if platform.bind_new_client_check_v1(id_test,actor,stamp+interval '2 milliseconds',project,'gpt-6.2-sol',b)<>'OK' then raise exception 'STOP: config renewal'; end if;
  if not platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',b) or (select config_version from platform.client_connections where client_id=id_test)<>2 then raise exception 'STOP: config renewal verification'; end if;
  update platform.clients set status='suspended' where id=id_test;
  if platform.authorize_new_client_budget_v1(id_test,actor,project,'gpt-6.2-sol',b) then raise exception 'STOP: suspended access'; end if;
  raise exception 'intentional rollback' using errcode='P042E';
 exception when sqlstate 'P042E' then null;
 end;
 if before_checks is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) from platform.client_installation_checks c) or before_clients is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by id),'[]'::jsonb) from platform.clients c) or before_connections is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id),'[]'::jsonb) from platform.client_connections c) or before_history is distinct from (select coalesce(jsonb_agg(to_jsonb(c) order by client_id,component),'[]'::jsonb) from platform.client_schema_installations c) or before_audit<>(select count(*) from platform.audit_events) then raise exception 'STOP: persistent data changed'; end if;
 if exists(select 1 from pg_roles r where rolname in ('anon','authenticated','service_role') and (has_function_privilege(r.oid,'platform.bind_new_client_check_v1(text,uuid,timestamptz,text,text,text)','EXECUTE') or has_function_privilege(r.oid,'platform.authorize_new_client_budget_v1(text,uuid,text,text,text)','EXECUTE'))) or has_any_column_privilege('hollobiz_install_sync_writer','platform.client_connections','SELECT,INSERT,UPDATE,REFERENCES') then raise exception 'STOP: unexpected grants'; end if;
end; $$;
commit;
select 'STEP 04-02B-2C-2 SQL PASS' as result,(select count(*) from platform.client_installation_checks) as saved_checks,(select count(*) from platform.client_connections) as connection_count;
