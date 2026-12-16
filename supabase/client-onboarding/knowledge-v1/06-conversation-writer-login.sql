-- STEP 05B-2 | __CLIENT_ID__ | credential provisioning; never share rendered SQL.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; w text:=c||'_conv_write'; e text:=c||'_conv_exec'; p regprocedure:=to_regprocedure('ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)');
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if p is null or to_regprocedure('ai_knowledge.conversation_writer_identity_v1()') is not null or (select count(*) from pg_roles where rolname in (w,e) and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))<>2 or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (w,e)) then raise exception 'STOP: unexpected writer state or already installed'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=p and f.prosecdef and a.rolname=e) or not has_function_privilege(w,p,'EXECUTE') or has_schema_privilege(w,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(w,n.oid,'USAGE,CREATE')) or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (has_table_privilege(w,a.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,a.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: unexpected writer privileges'; end if;
 execute format('grant select(client_id) on ai_knowledge.tenant_identity to %I',e);
 execute format('create policy conversation_executor_identity on ai_knowledge.tenant_identity for select to %I using(client_id=%L)',e,c);
 execute format('grant create on schema ai_knowledge to %I',e);
end; $$;
create function ai_knowledge.conversation_writer_identity_v1() returns text
language sql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
 select case when count(*)=1 and min(client_id)='__CLIENT_ID__' then min(client_id) else null end from ai_knowledge.tenant_identity;
$$;
revoke all on function ai_knowledge.conversation_writer_identity_v1() from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.conversation_writer_identity_v1() owner to __CLIENT_ID___conv_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___conv_exec;
grant execute on function ai_knowledge.conversation_writer_identity_v1() to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; w text:=c||'_conv_write'; e text:=c||'_conv_exec'; p regprocedure:='ai_knowledge.conversation_writer_identity_v1()'::regprocedure; f regprocedure:='ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)'::regprocedure;
begin
 if ai_knowledge.conversation_writer_identity_v1() is distinct from c or not has_function_privilege(w,p,'EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_billing_writer',c||'_budget_manager',c||'_knowledge_read',c||'_knowledge_exec','hollobiz_install_sync_writer') and (has_function_privilege(a.oid,p,'EXECUTE') or has_function_privilege(a.oid,f,'EXECUTE'))) then raise exception 'STOP: writer function privileges'; end if;
 execute format('alter role %I login password %L',w,'__SCRAM_VERIFIER__');
 if not exists(select 1 from pg_roles where rolname=w and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: writer login or isolation'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05B-2 WRITER SQL PASS' as result,'LOGIN' as conversation_writer;
