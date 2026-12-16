-- STEP 05C-1 | __CLIENT_ID__ | approved catalog metadata only; no credentials.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; t text;
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if to_regprocedure('ai_knowledge.read_learning_catalog_v1(text,text)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname='learning_catalog_read') then raise exception 'STOP: already installed'; end if;
 if (select count(*) from pg_roles where rolname in (e,r) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=r or not rolcanlogin))<>2 or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,r)) or not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)') and p.prosecdef and a.rolname=e and has_function_privilege(r,p.oid,'EXECUTE')) then raise exception 'STOP: reader boundary missing'; end if;
 if has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(r,'ai_knowledge','CREATE') or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (not a.relrowsecurity or has_table_privilege(r,a.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r,a.oid,'SELECT,INSERT,UPDATE,REFERENCES') or has_table_privilege(e,a.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,a.oid,'INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: unsafe reader privileges'; end if;
 execute format('grant create on schema ai_knowledge to %I',e);
 execute format('grant select(key) on ai_knowledge.categories to %I',e);
 execute format('grant select(name) on ai_knowledge.category_revisions to %I',e);
 foreach t in array array['attribute_definitions','attribute_revisions'] loop
  execute format('create policy learning_catalog_read on ai_knowledge.%I for select to %I using(client_id=%L)',t,e,c);
 end loop;
 execute format('grant select(client_id,id,category_id,key,current_revision_no,status) on ai_knowledge.attribute_definitions to %I',e);
 execute format('grant select(client_id,attribute_id,revision_no,label,data_type,minimum_role,approved_at) on ai_knowledge.attribute_revisions to %I',e);
end; $$;
-- NULL means denied or too large; never silently truncate a catalog used for reuse decisions.
create function ai_knowledge.read_learning_catalog_v1(p_client_id text,p_role text) returns jsonb
language sql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
 with recursive allowed(id,parent_id,key,name,revision_no,depth) as (
  select c.id,c.parent_id,c.key,v.name,v.revision_no,1 from ai_knowledge.categories c join ai_knowledge.category_revisions v on v.client_id=c.client_id and v.category_id=c.id and v.revision_no=c.current_revision_no
  where p_client_id='__CLIENT_ID__' and p_role in ('public','staff','admin','owner') and c.client_id=p_client_id and c.parent_id is null and c.status='active' and v.approved_at is not null and array_position(array['public','staff','admin','owner'],v.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
  union all
  select c.id,c.parent_id,c.key,v.name,v.revision_no,a.depth+1 from allowed a join ai_knowledge.categories c on c.client_id=p_client_id and c.parent_id=a.id join ai_knowledge.category_revisions v on v.client_id=c.client_id and v.category_id=c.id and v.revision_no=c.current_revision_no
  where a.depth<128 and c.status='active' and v.approved_at is not null and array_position(array['public','staff','admin','owner'],v.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 ), cats as (select id,parent_id,key,name,revision_no from allowed limit 51), attrs as (
  select d.id,d.category_id,d.key,v.label,v.data_type,v.revision_no from cats c join ai_knowledge.attribute_definitions d on d.client_id=p_client_id and d.category_id=c.id join ai_knowledge.attribute_revisions v on v.client_id=d.client_id and v.attribute_id=d.id and v.revision_no=d.current_revision_no
  where d.status='active' and v.approved_at is not null and array_position(array['public','staff','admin','owner'],v.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role) limit 201
 ) select case when p_client_id='__CLIENT_ID__' and p_role in ('public','staff','admin','owner') and (select count(*) from cats)<=50 and (select count(*) from attrs)<=200 and not exists(select 1 from allowed where depth=128) then jsonb_build_object('categories',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from cats c),'[]'::jsonb),'attributes',coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from attrs a),'[]'::jsonb)) else null end;
$$;
revoke all on function ai_knowledge.read_learning_catalog_v1(text,text) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_learning_catalog_v1(text,text) owner to __CLIENT_ID___knowledge_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___knowledge_exec;
grant execute on function ai_knowledge.read_learning_catalog_v1(text,text) to __CLIENT_ID___knowledge_read;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; p regprocedure:='ai_knowledge.read_learning_catalog_v1(text,text)'::regprocedure; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); child uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); x uuid:=gen_random_uuid(); y uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); before_catalog jsonb; v jsonb; z record;
begin
 if not has_function_privilege(r,p,'EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_roles pr where pr.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_billing_writer',c||'_budget_manager',c||'_conv_write',c||'_conv_exec','hollobiz_install_sync_writer') and has_function_privilege(pr.oid,p,'EXECUTE')) or has_column_privilege(e,'ai_knowledge.attribute_revisions','validation_rules','SELECT') or has_column_privilege(e,'ai_knowledge.knowledge_revisions','attributes','SELECT') then raise exception 'STOP: catalog privilege boundary'; end if;
 if ai_knowledge.read_learning_catalog_v1(c||'_other','owner') is not null or ai_knowledge.read_learning_catalog_v1(c,'platform_admin') is not null or ai_knowledge.read_learning_catalog_v1(c,null) is not null then raise exception 'STOP: invalid catalog scope'; end if;
 select ai_knowledge.read_learning_catalog_v1(c,'owner') into before_catalog;
 if before_catalog is distinct from '{"categories":[],"attributes":[]}'::jsonb or exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.attribute_definitions) then raise exception 'STOP: existing catalog requires migration review'; end if;
 begin
  insert into ai_knowledge.categories(id,client_id,key,parent_id) values(a,c,'verify_public',null),(b,c,'verify_owner',null),(child,c,'verify_child',b),(d,c,'verify_draft',null);
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,a,1,'Public','public',actor,now()),(c,b,1,'Owner','owner',actor,now()),(c,child,1,'Child','public',actor,now()),(c,a,2,'Not current','public',actor,now());
  update ai_knowledge.categories set status='active',current_revision_no=1 where id in (a,b,child);
  insert into ai_knowledge.attribute_definitions(id,client_id,category_id,key) values(x,c,a,'visible'),(y,c,a,'private');
  insert into ai_knowledge.attribute_revisions(client_id,attribute_id,revision_no,label,data_type,minimum_role,approved_by,approved_at) values(c,x,1,'Visible','text','public',actor,now()),(c,y,1,'Private','number','admin',actor,now()),(c,x,2,'Not current','date','public',actor,now());
  update ai_knowledge.attribute_definitions set status='active',current_revision_no=1 where id in (x,y);
  for z in select * from (values ('public',1,1),('staff',1,1),('admin',1,2),('owner',3,2)) as m(role_name,nc,na) loop
   v:=ai_knowledge.read_learning_catalog_v1(c,z.role_name);
   if jsonb_array_length(v->'categories') is distinct from z.nc or jsonb_array_length(v->'attributes') is distinct from z.na or exists(select 1 from jsonb_array_elements(v->'categories') k where k->>'revision_no'<>'1') or exists(select 1 from jsonb_array_elements(v->'attributes') k where k->>'revision_no'<>'1') then raise exception 'STOP: catalog visibility/current revision'; end if;
  end loop;
  raise exception 'intentional catalog rollback' using errcode='P05C1';
 exception when sqlstate 'P05C1' then null;
 end;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.category_revisions) or exists(select 1 from ai_knowledge.attribute_definitions) or exists(select 1 from ai_knowledge.attribute_revisions) or ai_knowledge.read_learning_catalog_v1(c,'owner') is distinct from before_catalog or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: synthetic data or isolation mismatch'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05C-1 SQL PASS' as result,0 as catalog_categories,0 as catalog_attributes;
