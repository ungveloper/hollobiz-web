-- STEP 05F-3A | __CLIENT_ID__ | candidate hydration, NOT complete knowledge coverage.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; p regprocedure:=to_regprocedure('ai_knowledge.read_approved_entries_v1(text,text,uuid,integer)');
begin
 if current_setting('server_encoding')<>'UTF8' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if to_regprocedure('ai_knowledge.read_answer_candidates_v1(text,text,uuid[])') is not null then raise exception 'STOP: already installed'; end if;
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=p and f.prosecdef and f.provolatile='s' and a.rolname=e and f.prosrc=$expected$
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
$expected$) or not has_function_privilege(r,p,'EXECUTE') or to_regprocedure('ai_knowledge.search_learning_candidates_v1(text,text,text,integer)') is null or to_regprocedure('ai_knowledge.record_learning_draft_v5(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') is null then raise exception 'STOP: previous boundaries required'; end if;
 if (select count(*) from pg_roles where rolname in (e,r) and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls) and (rolname=r or not rolcanlogin))<>2 or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,r)) or has_schema_privilege(e,'ai_knowledge','CREATE') or has_schema_privilege(r,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe knowledge roles'; end if;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.category_revisions) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.knowledge_revisions) or exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) then raise exception 'STOP: existing learning data requires migration review'; end if;
 execute format('grant create on schema ai_knowledge to %I',e);
end; $$;
create function ai_knowledge.read_answer_candidates_v1(p_client_id text,p_role text,p_ids uuid[])
returns table(entry_id uuid,revision_no integer,title text,content text)
language sql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
 with recursive allowed_categories(id,depth) as (
  select c.id,1 from ai_knowledge.categories c join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where p_client_id='__CLIENT_ID__' and cardinality(p_ids) between 1 and 10
    and case when array_ndims(p_ids)=1 then array_position(p_ids,null::uuid) is null else false end
    and (select count(distinct x.id) from unnest(p_ids) as x(id))=cardinality(p_ids) and p_role in ('public','staff','admin','owner') and c.client_id=p_client_id and c.parent_id is null and c.status='active' and cr.approved_at is not null
    and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
  union all
  select c.id,a.depth+1 from allowed_categories a join ai_knowledge.categories c on c.parent_id=a.id and c.client_id=p_client_id
  join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no
  where a.depth<128 and c.status='active' and cr.approved_at is not null
    and array_position(array['public','staff','admin','owner'],cr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 )
 select k.id,kr.revision_no,kr.title,kr.content from allowed_categories a join ai_knowledge.knowledge_entries k on k.category_id=a.id and k.client_id=p_client_id
 join ai_knowledge.knowledge_revisions kr on kr.client_id=k.client_id and kr.entry_id=k.id and kr.revision_no=k.current_revision_no
 where k.status='active' and kr.approved_at is not null and k.id=any(p_ids) and octet_length(kr.title)+octet_length(kr.content)<=65536
  and array_position(array['public','staff','admin','owner'],kr.minimum_role)<=array_position(array['public','staff','admin','owner'],p_role)
 order by k.id;
$$;
revoke all on function ai_knowledge.read_answer_candidates_v1(text,text,uuid[]) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_answer_candidates_v1(text,text,uuid[]) owner to __CLIENT_ID___knowledge_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___knowledge_exec;
grant execute on function ai_knowledge.read_answer_candidates_v1(text,text,uuid[]) to __CLIENT_ID___knowledge_read;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_knowledge_exec'; r text:=c||'_knowledge_read'; p regprocedure:='ai_knowledge.read_answer_candidates_v1(text,text,uuid[])'::regprocedure;
 cat uuid:=gen_random_uuid(); privatecat uuid:=gen_random_uuid(); childcat uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); k uuid; target uuid:='ffffffff-ffff-ffff-ffff-fffffffffff1'; hidden uuid:='ffffffff-ffff-ffff-ffff-fffffffffff2'; staff_id uuid:='ffffffff-ffff-ffff-ffff-fffffffffff3'; archived uuid:='ffffffff-ffff-ffff-ffff-fffffffffff4'; draft_id uuid:='ffffffff-ffff-ffff-ffff-fffffffffff5'; large_id uuid:='ffffffff-ffff-ffff-ffff-fffffffffff6'; i integer; v jsonb; baseline bigint:=(select count(*) from ai_billing.requests);
begin
 if not exists(select 1 from pg_proc f join pg_roles a on a.oid=f.proowner where f.oid=p and f.prosecdef and f.provolatile='s' and a.rolname=e and 'row_security=on'=any(f.proconfig)) or not has_function_privilege(r,p,'EXECUTE') or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_billing_writer',c||'_conv_write',c||'_conv_exec') and has_function_privilege(a.oid,p,'EXECUTE')) or exists(select 1 from pg_proc f cross join lateral aclexplode(coalesce(f.proacl,acldefault('f',f.proowner))) a where f.oid=p and a.privilege_type='EXECUTE' and a.grantee not in (f.proowner,(select oid from pg_roles where rolname=r))) then raise exception 'STOP: candidate RPC ACL'; end if;
 if exists(select 1 from pg_class t join pg_namespace n on n.oid=t.relnamespace where n.nspname='ai_knowledge' and t.relkind='r' and (has_table_privilege(r,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r,t.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: reader direct access'; end if;
 begin
  insert into ai_knowledge.categories(id,client_id,key,parent_id) values(cat,c,'verify_candidate_public',null),(privatecat,c,'verify_candidate_owner',null),(childcat,c,'verify_candidate_child',privatecat);
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,cat,1,'Verification','public',actor,now()),(c,privatecat,1,'Verification','owner',actor,now()),(c,childcat,1,'Verification','public',actor,now());
  update ai_knowledge.categories set status='active',current_revision_no=1 where id in (cat,privatecat,childcat);
  for i in 1..60 loop
   k:=('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(k,c,cat);
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,1,'기타 자료','일반 안내','public',actor,now());
   update ai_knowledge.knowledge_entries set status='active',current_revision_no=1 where id=k;
  end loop;
  foreach k in array array[target,hidden,staff_id,archived,draft_id] loop
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(k,c,case when k=hidden then childcat else cat end);
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,1,'진료시간','진료시간 09:00',case when k=staff_id then 'staff' else 'public' end,actor,now());
   update ai_knowledge.knowledge_entries set status=case when k=archived then 'archived' when k=draft_id then 'draft' else 'active' end,current_revision_no=1 where id=k;
  end loop;
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,target,2,'진료시간','진료시간 10:00','public',actor,now());
  update ai_knowledge.knowledge_entries set current_revision_no=2 where id=target;
  if (select count(*) from ai_knowledge.read_approved_entries_v1(c,'public',null,50))<>50 or exists(select 1 from ai_knowledge.read_approved_entries_v1(c,'public',null,50) where entry_id=target) then raise exception 'STOP: full-read fixture'; end if;
  v:=ai_knowledge.search_learning_candidates_v1(c,'public','진료시간',10);
  if v->>'status' is distinct from 'ok' or v->>'candidateCount' is distinct from '1' or v#>>'{candidates,0,entryId}' is distinct from target::text or v#>>'{candidates,0,revisionNo}' is distinct from '2' then raise exception 'STOP: indexed search fixture'; end if;
  if (select count(*) from ai_knowledge.read_answer_candidates_v1(c,'public',array[target,hidden,staff_id,archived,draft_id]))<>1 or not exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'public',array[target]) where revision_no=2 and content='진료시간 10:00') or (select count(*) from ai_knowledge.read_answer_candidates_v1(c,'staff',array[target,hidden,staff_id]))<>2 or (select count(*) from ai_knowledge.read_answer_candidates_v1(c,'admin',array[target,hidden,staff_id]))<>2 or (select count(*) from ai_knowledge.read_answer_candidates_v1(c,'owner',array[target,hidden,staff_id,archived,draft_id]))<>3 then raise exception 'STOP: scoped current candidate hydration'; end if;
  if exists(select 1 from ai_knowledge.read_answer_candidates_v1(c||'_other','owner',array[target])) or exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'root',array[target])) or exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'owner',array[target,target])) or exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'owner',array[target,null::uuid])) or exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'owner',null::uuid[])) or exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'owner',array[]::uuid[])) or exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'owner',array(select gen_random_uuid() from generate_series(1,11)))) then raise exception 'STOP: invalid candidate request'; end if;
  insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(large_id,c,privatecat);
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,large_id,1,'Large',repeat('x',65537),'owner',actor,now());
  update ai_knowledge.knowledge_entries set status='active',current_revision_no=1 where id=large_id;
  if exists(select 1 from ai_knowledge.read_answer_candidates_v1(c,'owner',array[large_id])) or ai_knowledge.search_learning_candidates_v1(c,'owner','진료시간',10)->>'status' is distinct from 'unsupported_documents' then raise exception 'STOP: oversized candidate'; end if;
  raise exception 'intentional candidate hydration rollback' using errcode='P05F3';
 exception when sqlstate 'P05F3' then null;
 end;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.category_revisions) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.knowledge_revisions) or exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or baseline<>(select count(*) from ai_billing.requests) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05F-3A SQL PASS' as result,(select count(*) from ai_knowledge.knowledge_entries) as knowledge_entries,1 as verified_candidate_rpc;
