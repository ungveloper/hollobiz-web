-- STEP 05A | CENTRAL | hollobiz only. No client activation or data writes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz')
 or to_regprocedure('public.hollobiz_client_access_v1(boolean)') is null
 or to_regprocedure('platform.authorize_new_client_budget_v1(text,uuid,text,text,text)') is null
 or to_regprocedure('platform.authorize_client_knowledge_config_v1(text,text,text,text)') is not null
 then raise exception 'STOP: wrong project, baseline or already installed'; end if;
end; $$;
-- Configuration gate only, NOT membership authorization. The trusted caller must
-- independently verify the live customer session and membership under the runtime lock.
grant create on schema platform to hollobiz_install_sync_executor;
create function platform.authorize_client_knowledge_config_v1(p_client text,p_project text,p_model text,p_fingerprint text) returns boolean
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select coalesce(exists(select 1 from platform.clients c join platform.client_installation_checks v on v.client_id=c.id
 where c.id=p_client and c.status='active' and v.billing and v.knowledge and v.budget_manager and v.model and v.supabase_configured
 and ((c.id in ('hollobiz','cheongmaek') and p_project is null and p_model is null and p_fingerprint is null)
 or (c.id not in ('hollobiz','cheongmaek') and exists(select 1 from platform.client_connections b
 where b.client_id=c.id and b.credential_ref=c.id and b.supabase_project_ref=p_project and b.openai_model=p_model and b.config_fingerprint=p_fingerprint and b.verified_at=v.checked_at)))),false);
$$;
revoke all on function platform.authorize_client_knowledge_config_v1(text,text,text,text) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function platform.authorize_client_knowledge_config_v1(text,text,text,text) owner to hollobiz_install_sync_executor;
revoke create on schema platform from hollobiz_install_sync_executor;
grant execute on function platform.authorize_client_knowledge_config_v1(text,text,text,text) to hollobiz_install_sync_writer;
do $$
declare p regprocedure:='platform.authorize_client_knowledge_config_v1(text,text,text,text)'::regprocedure; c text:='verify_'||replace(gen_random_uuid()::text,'-',''); actor uuid; stamp timestamptz:=clock_timestamp(); project text:=left(replace(gen_random_uuid()::text,'-',''),20); fp text:=repeat('a',64); snapshot jsonb; after_snapshot jsonb;
begin
 if exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin') and has_function_privilege(r.oid,p,'EXECUTE')) or not has_function_privilege('hollobiz_install_sync_writer',p,'EXECUTE') or has_schema_privilege('hollobiz_install_sync_executor','platform','CREATE') then raise exception 'STOP: grants'; end if;
 if platform.authorize_client_knowledge_config_v1(c,project,'gpt-6.2-sol',fp) then raise exception 'STOP: unknown tenant'; end if;
 select user_id into strict actor from platform.platform_admins where status='active';
 select jsonb_build_array((select jsonb_agg(to_jsonb(x) order by id) from platform.clients x),(select jsonb_agg(to_jsonb(x) order by client_id) from platform.client_connections x),(select jsonb_agg(to_jsonb(x) order by client_id) from platform.client_installation_checks x),(select count(*) from platform.audit_events)) into snapshot;
 begin
  insert into platform.clients(id,display_name,status) values(c,'Rollback knowledge configuration','draft');
  if platform.bind_new_client_check_v1(c,actor,stamp,project,'gpt-6.2-sol',fp)<>'OK' then raise exception 'STOP: binding probe'; end if;
  if platform.authorize_client_knowledge_config_v1(c,project,'gpt-6.2-sol',fp) then raise exception 'STOP: draft admitted'; end if;
  update platform.clients set status='active' where id=c;
  if not platform.authorize_client_knowledge_config_v1(c,project,'gpt-6.2-sol',fp) or platform.authorize_client_knowledge_config_v1(c,project,'gpt-6.2-sol',repeat('b',64)) or platform.authorize_client_knowledge_config_v1(c,null,null,null) then raise exception 'STOP: binding gate'; end if;
  update platform.clients set status='suspended' where id=c;
  if platform.authorize_client_knowledge_config_v1(c,project,'gpt-6.2-sol',fp) then raise exception 'STOP: suspended admitted'; end if;
  raise exception 'intentional rollback' using errcode='P0501';
 exception when sqlstate 'P0501' then null;
 end;
 select jsonb_build_array((select jsonb_agg(to_jsonb(x) order by id) from platform.clients x),(select jsonb_agg(to_jsonb(x) order by client_id) from platform.client_connections x),(select jsonb_agg(to_jsonb(x) order by client_id) from platform.client_installation_checks x),(select count(*) from platform.audit_events)) into after_snapshot;
 if snapshot is distinct from after_snapshot then raise exception 'STOP: permanent probe data'; end if;
end; $$;
commit;
select 'STEP 05A CENTRAL SQL PASS' as result,(select count(*) from platform.clients) as clients;
