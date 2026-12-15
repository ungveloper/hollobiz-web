-- STEP 04-02B-2B | __CLIENT_ID__ | read-only installation inspector.
-- Execute once in matching project. No budgets, credentials or knowledge data changed.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; r text:=c||'_install_inspector';
begin
 if c not in ('hollobiz','cheongmaek') or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or (select count(*) from ai_knowledge.tenant_identity)<>1 or to_regprocedure('ai_billing.set_monthly_budget(text,date,bigint,bigint,uuid)') is null then raise exception 'STOP: incorrect tenant or missing installation'; end if;
 if exists(select 1 from pg_roles where rolname=r) or to_regprocedure('ai_billing.inspect_installation_v1()') is not null then raise exception 'STOP: inspector already installed'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',r);
 execute format('grant %I to %I',r,current_user);
 execute format('grant usage on schema ai_knowledge to %I',r);
 execute format('grant select on ai_knowledge.tenant_identity to %I',r);
 execute format('create policy installation_identity_read on ai_knowledge.tenant_identity for select to %I using(client_id=%L)',r,c);
 execute format('grant usage,create on schema ai_billing to %I',r);
end; $$;
create function ai_billing.inspect_installation_v1() returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select jsonb_build_object(
 'identity', (select count(*)=1 and coalesce(bool_and(client_id='__CLIENT_ID__' and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0'),false) from ai_knowledge.tenant_identity),
 'tables', (select count(*)=15 and coalesce(bool_and(c.relrowsecurity and c.relname::text=any(array['tenant_identity','conversations','conversation_messages','categories','category_revisions','attribute_definitions','attribute_revisions','knowledge_entries','knowledge_revisions','knowledge_relations','relation_revisions','change_requests','change_items','approval_events','audit_events'])),false) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='ai_knowledge' and c.relkind='r'),
 'isolated', (select count(*)=7 and coalesce(bool_and(not has_schema_privilege(r.oid,'ai_knowledge','USAGE,CREATE') and not exists(select 1 from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='ai_knowledge' and c.relkind='r' and (has_table_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,c.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) and not exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='ai_knowledge' and has_function_privilege(r.oid,p.oid,'EXECUTE'))),false) from pg_roles r where r.rolname in ('anon','authenticated','service_role','__CLIENT_ID___billing_writer','__CLIENT_ID___billing_executor','__CLIENT_ID___budget_manager','__CLIENT_ID___budget_executor'))
 );
$$;
revoke all on function ai_billing.inspect_installation_v1() from public,anon,authenticated,service_role;
alter function ai_billing.inspect_installation_v1() owner to __CLIENT_ID___install_inspector;
revoke create on schema ai_billing from __CLIENT_ID___install_inspector;
grant execute on function ai_billing.inspect_installation_v1() to __CLIENT_ID___billing_writer;
do $$
declare v jsonb; c constant text:='__CLIENT_ID__'; r text:=c||'_install_inspector';
begin
 select ai_billing.inspect_installation_v1() into v;
 if v is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: installation or isolation check failed'; end if;
 if exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor') and has_function_privilege(a.oid,'ai_billing.inspect_installation_v1()','EXECUTE')) or not has_function_privilege(c||'_billing_writer','ai_billing.inspect_installation_v1()','EXECUTE') or has_schema_privilege(r,'ai_billing','CREATE') then raise exception 'STOP: incorrect inspector permissions'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 04-02B-2B SQL PASS' as result;
