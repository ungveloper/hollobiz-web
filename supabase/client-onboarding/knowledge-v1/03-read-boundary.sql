-- STEP 04-05 | __CLIENT_ID__ | approved knowledge read boundary (NOLOGIN).
-- Run complete rendered batch once. No runtime credentials, existing content or billing writes.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; t text;
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if exists(select 1 from pg_roles where rolname in (e,r)) or to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname='knowledge_executor_read') then raise exception 'STOP: already installed or unexpected role/policy'; end if;
 -- The current migration is for pre-learning databases only. Never clear existing content.
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.knowledge_entries) then raise exception 'STOP: existing knowledge requires migration review'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',r);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 execute format('grant usage on schema ai_knowledge to %I',r);
 foreach t in array array['categories','category_revisions','knowledge_entries','knowledge_revisions'] loop
  execute format('create policy knowledge_executor_read on ai_knowledge.%I for select to %I using(client_id=%L)',t,e,c);
 end loop;
 -- Column grants intentionally omit attributes, sources, approval actors and history metadata.
 execute format('grant select (client_id,id,parent_id,current_revision_no,status) on ai_knowledge.categories to %I',e);
 execute format('grant select (client_id,category_id,revision_no,minimum_role,approved_at) on ai_knowledge.category_revisions to %I',e);
 execute format('grant select (client_id,id,category_id,current_revision_no,status) on ai_knowledge.knowledge_entries to %I',e);
 execute format('grant select (client_id,entry_id,revision_no,title,content,minimum_role,approved_at) on ai_knowledge.knowledge_revisions to %I',e);
end; $$;
-- Only a trusted server may supply the role, derived from central authorization. No browser grant.
-- Walk from eligible roots: restrictive/draft/archived ancestors and orphaned/cyclic trees are excluded.
create function ai_knowledge.read_approved_entries_v1(p_client_id text,p_role text,p_after uuid,p_limit integer)
returns table(entry_id uuid,revision_no integer,title text,content text)
language sql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
 with recursive allowed_categories(id,depth) as (
  select c.id,1 from ai_knowledge.categories c join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where p_client_id='__CLIENT_ID__' and p_role in ('public','staff','admin','owner') and c.client_id=p_client_id and c.parent_id is null and c.status='active' and cr.approved_at is not null
    and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
  union all
  select c.id,a.depth+1 from allowed_categories a join ai_knowledge.categories c on c.parent_id=a.id and c.client_id=p_client_id
  join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where a.depth<128 and c.status='active' and cr.approved_at is not null
    and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 )
 select k.id,kr.revision_no,kr.title,kr.content from allowed_categories a join ai_knowledge.knowledge_entries k on k.category_id=a.id and k.client_id=p_client_id
 join ai_knowledge.knowledge_revisions kr on kr.client_id=k.client_id and kr.entry_id=k.id and kr.revision_no=k.current_revision_no
 where k.status='active' and kr.approved_at is not null and (p_after is null or k.id>p_after)
  and array_position(array['public','staff','admin','owner'],kr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 order by k.id limit case when p_limit between 1 and 50 then p_limit else 0 end;
$$;
revoke all on function ai_knowledge.read_approved_entries_v1(text,text,uuid,integer) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_approved_entries_v1(text,text,uuid,integer) owner to __CLIENT_ID___knowledge_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___knowledge_exec;
grant execute on function ai_knowledge.read_approved_entries_v1(text,text,uuid,integer) to __CLIENT_ID___knowledge_read;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; p regprocedure:='ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)'::regprocedure; x record; cat uuid:=gen_random_uuid(); privatecat uuid:=gen_random_uuid(); childcat uuid:=gen_random_uuid(); draftcat uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); k uuid; public_id uuid; role_name text; i integer;
begin
 if (select count(*) from pg_roles where rolname in (e,r) and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))<>2 or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,r)) then raise exception 'STOP: unsafe knowledge roles'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=p and f.prosecdef and a.rolname=e) or not has_function_privilege(r,p,'EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(r,'ai_knowledge','CREATE') then raise exception 'STOP: function owner/grants'; end if;
 for x in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor',c||'_install_inspector',c||'_install_inspect','hollobiz_install_sync_writer','hollobiz_install_sync_executor',r,e) loop
  if (x.rolname not in (r,e) and has_function_privilege(x.oid,p,'EXECUTE')) or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (has_table_privilege(x.oid,a.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(x.oid,a.oid,'INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: unexpected knowledge permission'; end if;
  if x.rolname=r and exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (has_table_privilege(x.oid,a.oid,'SELECT') or has_any_column_privilege(x.oid,a.oid,'SELECT'))) then raise exception 'STOP: reader direct access'; end if;
 end loop;
 if has_column_privilege(e,'ai_knowledge.knowledge_revisions','attributes','SELECT') or has_any_column_privilege(e,'ai_knowledge.conversation_messages','SELECT') or has_any_column_privilege(e,'ai_knowledge.change_items','SELECT') or has_any_column_privilege(e,'ai_knowledge.approval_events','SELECT') then raise exception 'STOP: private columns accessible'; end if;
 if ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: existing isolation changed'; end if;
 begin
  insert into ai_knowledge.categories(id,client_id,key,parent_id) values(cat,c,'verify_public',null),(privatecat,c,'verify_owner',null),(childcat,c,'verify_child',privatecat),(draftcat,c,'verify_draft',null);
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,cat,1,'Verification','public',actor,now()),(c,privatecat,1,'Verification','owner',actor,now()),(c,childcat,1,'Verification','public',actor,now());
  update ai_knowledge.categories set status='active',current_revision_no=1 where id in (cat,privatecat,childcat);
  foreach role_name in array array['public','staff','admin','owner'] loop
   k:=gen_random_uuid(); if role_name='public' then public_id:=k; end if;
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(k,c,cat);
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,1,'verification',role_name,role_name,actor,now());
   update ai_knowledge.knowledge_entries set status='active',current_revision_no=1 where id=k;
  end loop;
  -- A public child cannot weaken its owner's ancestor; draft/archived entries remain hidden.
  foreach k in array array[gen_random_uuid(),gen_random_uuid(),gen_random_uuid()] loop
   i:=coalesce(i,0)+1;
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(k,c,case when i=1 then childcat when i=2 then draftcat else cat end);
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,1,'verification','hidden','public',actor,now());
   update ai_knowledge.knowledge_entries set status=case when i=3 then 'archived' else 'active' end,current_revision_no=1 where id=k;
  end loop;
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,public_id,2,'old-or-unpublished','never expose','public',actor,now());
  if (select count(*) from ai_knowledge.read_approved_entries_v1(c,'public',null,50))<>1 or (select count(*) from ai_knowledge.read_approved_entries_v1(c,'staff',null,50))<>2 or (select count(*) from ai_knowledge.read_approved_entries_v1(c,'admin',null,50))<>3 or (select count(*) from ai_knowledge.read_approved_entries_v1(c,'owner',null,50))<>5 then raise exception 'STOP: visibility matrix'; end if;
  if exists(select 1 from ai_knowledge.read_approved_entries_v1(c||'_other','owner',null,50)) or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,'platform_admin',null,50)) or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,null,null,50)) or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,'owner',null,51)) or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,'owner',null,null)) or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,'public',public_id,50)) or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,'owner',null,50) where revision_no<>1) then raise exception 'STOP: invalid access or noncurrent revision'; end if;
  raise exception 'intentional knowledge test rollback' using errcode='P0450';
 exception when sqlstate 'P0450' then null;
 end;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.category_revisions) or exists(select 1 from ai_knowledge.knowledge_revisions) then raise exception 'STOP: synthetic data remains'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 04-05 SQL PASS' as result,'NOLOGIN' as knowledge_reader;
