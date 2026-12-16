-- STEP 05E-3A | __CLIENT_ID__ | indexed identity hints; no runtime integration or approval.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_match_exec'; w text:=c||'_conv_exec'; t text;
begin
 if current_setting('server_encoding')<>'UTF8' or (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.find_learning_identity_v1(text,text)') is not null or to_regclass('ai_knowledge.learning_identity_revision_idx') is not null or to_regclass('ai_knowledge.learning_identity_draft_idx') is not null or to_regclass('ai_knowledge.learning_identity_unsupported_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.record_learning_draft_v3(text,uuid,uuid,uuid,uuid,uuid,jsonb,jsonb,jsonb)') and p.prosecdef and r.rolname=w and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(c||'_conv_write',p.oid,'EXECUTE')) then raise exception 'STOP: comparison v3 required'; end if;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) then raise exception 'STOP: existing learning data requires migration review'; end if;
 if btrim(regexp_replace(normalize(U&'\1100\1161',NFC) collate "C",'[[:space:]]+',' ','g')) is distinct from U&'\AC00' or btrim(regexp_replace(normalize(E'  a\t\nb  ',NFC) collate "C",'[[:space:]]+',' ','g')) is distinct from 'a b' then raise exception 'STOP: normalization contract'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 foreach t in array array['categories','category_revisions','knowledge_entries','knowledge_revisions'] loop
  execute format('create policy learning_identity_read on ai_knowledge.%I for select to %I using(client_id=%L)',t,e,c);
 end loop;
 foreach t in array array['change_requests','change_items'] loop
  execute format('create policy learning_identity_read on ai_knowledge.%I for select to %I using(client_id=%L and status in (''draft'',''pending'',''conflict''))',t,e,c);
 end loop;
end; $$;
grant select(client_id,id,parent_id,current_revision_no,status) on ai_knowledge.categories to __CLIENT_ID___match_exec;
grant select(client_id,category_id,revision_no,approved_at) on ai_knowledge.category_revisions to __CLIENT_ID___match_exec;
grant select(client_id,id,category_id,current_revision_no,status) on ai_knowledge.knowledge_entries to __CLIENT_ID___match_exec;
grant select(client_id,entry_id,revision_no,content,approved_at) on ai_knowledge.knowledge_revisions to __CLIENT_ID___match_exec;
grant select(client_id,id,status) on ai_knowledge.change_requests to __CLIENT_ID___match_exec;
grant select(client_id,id,change_request_id,status,target_type,proposed_snapshot) on ai_knowledge.change_items to __CLIENT_ID___match_exec;
-- Hash is only an index accelerator; exact normalized text equality is also mandatory.
-- No uniqueness assertion: identical wording can legitimately belong to different contexts.
create index learning_identity_revision_idx on ai_knowledge.knowledge_revisions (client_id,md5(btrim(regexp_replace(normalize(content,NFC) collate "C",'[[:space:]]+',' ','g'))));
create index learning_identity_draft_idx on ai_knowledge.change_items (client_id,md5(btrim(regexp_replace(normalize(proposed_snapshot#>>'{fact,evidence}',NFC) collate "C",'[[:space:]]+',' ','g')))) where status in ('draft','pending','conflict') and target_type='entry' and proposed_snapshot->>'format' in ('learning_fact_v2','learning_fact_v3') and jsonb_typeof(proposed_snapshot#>'{fact,evidence}')='string' and length(proposed_snapshot#>>'{fact,evidence}') between 1 and 500 and octet_length(proposed_snapshot#>>'{fact,evidence}')<=2000 and btrim(regexp_replace(normalize(proposed_snapshot#>>'{fact,evidence}',NFC) collate "C",'[[:space:]]+',' ','g'))<>'';
create index learning_identity_unsupported_idx on ai_knowledge.change_items(client_id,change_request_id) where status in ('draft','pending','conflict') and target_type='entry' and ((proposed_snapshot->>'format' in ('learning_fact_v2','learning_fact_v3') and jsonb_typeof(proposed_snapshot#>'{fact,evidence}')='string' and length(proposed_snapshot#>>'{fact,evidence}') between 1 and 500 and octet_length(proposed_snapshot#>>'{fact,evidence}')<=2000 and btrim(regexp_replace(normalize(proposed_snapshot#>>'{fact,evidence}',NFC) collate "C",'[[:space:]]+',' ','g'))<>'') is not true);
-- Internal owner-level comparison only. Never callable by a browser, reader or LOGIN writer.
-- A hit is a hint, not proof of semantic identity. A miss is not a new-entry decision.
create function ai_knowledge.find_learning_identity_v1(p_client text,p_text text) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare needle text; digest text; approved jsonb; pending jsonb;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_text is null or length(p_text) not between 1 and 500 or octet_length(p_text)>2000 then return jsonb_build_object('status','invalid'); end if;
 needle:=btrim(regexp_replace(normalize(p_text,NFC) collate "C",'[[:space:]]+',' ','g'));
 if needle='' then return jsonb_build_object('status','invalid'); end if;
 digest:=md5(needle);
 if exists(select 1 from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and ((i.proposed_snapshot->>'format' in ('learning_fact_v2','learning_fact_v3') and jsonb_typeof(i.proposed_snapshot#>'{fact,evidence}')='string' and length(i.proposed_snapshot#>>'{fact,evidence}') between 1 and 500 and octet_length(i.proposed_snapshot#>>'{fact,evidence}')<=2000 and btrim(regexp_replace(normalize(i.proposed_snapshot#>>'{fact,evidence}',NFC) collate "C",'[[:space:]]+',' ','g'))<>'') is not true)) then return jsonb_build_object('status','unsupported_pending'); end if;
 with recursive allowed(id,depth) as (
  select c.id,1 from ai_knowledge.categories c join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no where c.client_id=p_client and c.parent_id is null and c.status='active' and cr.approved_at is not null
  union all
  select c.id,a.depth+1 from allowed a join ai_knowledge.categories c on c.parent_id=a.id and c.client_id=p_client join ai_knowledge.category_revisions cr on cr.client_id=c.client_id and cr.category_id=c.id and cr.revision_no=c.current_revision_no where a.depth<128 and c.status='active' and cr.approved_at is not null
 ), matches as (
  select k.id,kr.revision_no,k.category_id,(kr.content collate "C"=p_text collate "C") as exact from ai_knowledge.knowledge_revisions kr join ai_knowledge.knowledge_entries k on k.client_id=kr.client_id and k.id=kr.entry_id and k.current_revision_no=kr.revision_no join allowed a on a.id=k.category_id
  where kr.client_id=p_client and k.status='active' and kr.approved_at is not null and md5(btrim(regexp_replace(normalize(kr.content,NFC) collate "C",'[[:space:]]+',' ','g')))=digest and btrim(regexp_replace(normalize(kr.content,NFC) collate "C",'[[:space:]]+',' ','g')) collate "C"=needle collate "C" order by k.id limit 51
 ) select coalesce(jsonb_agg(jsonb_build_object('entryId',id,'revisionNo',revision_no,'categoryId',category_id,'exact',exact) order by id),'[]'::jsonb) into approved from matches;
 select coalesce(jsonb_agg(jsonb_build_object('itemId',id,'requestId',change_request_id,'exact',exact) order by id),'[]'::jsonb) into pending from (
  select i.id,i.change_request_id,((i.proposed_snapshot#>>'{fact,evidence}') collate "C"=p_text collate "C") as exact from ai_knowledge.change_items i join ai_knowledge.change_requests r on r.client_id=i.client_id and r.id=i.change_request_id
  where i.client_id=p_client and i.status in ('draft','pending','conflict') and r.status in ('draft','pending','conflict') and i.target_type='entry' and i.proposed_snapshot->>'format' in ('learning_fact_v2','learning_fact_v3') and jsonb_typeof(i.proposed_snapshot#>'{fact,evidence}')='string' and length(i.proposed_snapshot#>>'{fact,evidence}') between 1 and 500 and octet_length(i.proposed_snapshot#>>'{fact,evidence}')<=2000 and btrim(regexp_replace(normalize(i.proposed_snapshot#>>'{fact,evidence}',NFC) collate "C",'[[:space:]]+',' ','g'))<>'' and md5(btrim(regexp_replace(normalize(i.proposed_snapshot#>>'{fact,evidence}',NFC) collate "C",'[[:space:]]+',' ','g')))=digest and btrim(regexp_replace(normalize(i.proposed_snapshot#>>'{fact,evidence}',NFC) collate "C",'[[:space:]]+',' ','g')) collate "C"=needle collate "C" order by i.id limit 51
 ) q;
 if jsonb_array_length(approved)>50 or jsonb_array_length(pending)>50 then return jsonb_build_object('status','overflow'); end if;
 return jsonb_build_object('status','ok','approved',approved,'pending',pending);
end; $$;
revoke all on function ai_knowledge.find_learning_identity_v1(text,text) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.find_learning_identity_v1(text,text) owner to __CLIENT_ID___match_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___match_exec;
grant execute on function ai_knowledge.find_learning_identity_v1(text,text) to __CLIENT_ID___conv_exec;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_match_exec'; f regprocedure:='ai_knowledge.find_learning_identity_v1(text,text)'::regprocedure; cat uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid(); req uuid:=gen_random_uuid(); rid uuid; k uuid; i integer; v jsonb; baseline bigint; fact text:='verification 09:00';
begin
 if not has_function_privilege(c||'_conv_exec',f,'EXECUTE') or exists(select 1 from pg_roles r where r.rolname in ('anon','authenticated','service_role','supabase_auth_admin',c||'_conv_write',c||'_knowledge_read',c||'_knowledge_exec',c||'_billing_writer',c||'_billing_executor',c||'_budget_manager',c||'_budget_executor','hollobiz_install_sync_writer') and has_function_privilege(r.oid,f,'EXECUTE')) or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=f and p.prosecdef and p.provolatile='s' and r.rolname=e) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=e) or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) or exists(select 1 from pg_roles where rolname=e and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_class a join pg_namespace n on n.oid=a.relnamespace where n.nspname='ai_knowledge' and a.relkind='r' and (has_table_privilege(e,a.oid,'INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,a.oid,'INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: unexpected match privileges'; end if;
 if (select count(*) from pg_index where indexrelid in ('ai_knowledge.learning_identity_revision_idx'::regclass,'ai_knowledge.learning_identity_draft_idx'::regclass,'ai_knowledge.learning_identity_unsupported_idx'::regclass) and indisvalid and indisready)<>3 then raise exception 'STOP: identity indexes invalid'; end if;
 if ai_knowledge.find_learning_identity_v1(c||'_other',fact) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.find_learning_identity_v1(c,' ') is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.find_learning_identity_v1(c,fact) is distinct from '{"status":"ok","approved":[],"pending":[]}'::jsonb then raise exception 'STOP: invalid scope or empty identity'; end if;
 select count(*) into baseline from ai_billing.requests;
 begin
  insert into ai_knowledge.categories(id,client_id,key) values(cat,c,'identity_probe');
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,cat,1,'Probe','owner',actor,now());
  update ai_knowledge.categories set status='active',current_revision_no=1 where id=cat;
  for i in 1..80 loop
   k:=gen_random_uuid();
   insert into ai_knowledge.knowledge_entries(id,client_id,category_id) values(k,c,cat);
   insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,1,'Probe',case when i=80 then fact when i=79 then E'verification\t09:00' when i in (77,78) then fact else 'unrelated '||i end,'owner',actor,now());
   if i=78 then insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,k,2,'Probe','verification 10:00','owner',actor,now()); end if;
   update ai_knowledge.knowledge_entries set status=case when i=77 then 'archived' else 'active' end,current_revision_no=case when i=78 then 2 else 1 end where id=k;
  end loop;
  insert into ai_knowledge.change_requests(id,client_id,proposed_by,status) values(req,c,actor,'pending');
  for i in 1..3 loop
   rid:=gen_random_uuid();
   insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(rid,c,req,'entry','create',jsonb_build_object('format','learning_fact_v3','fact',jsonb_build_object('evidence',case when i=3 then 'verification 10:00' else fact end)),'owner','owner',case when i=2 then 'rejected' else 'pending' end,rid);
  end loop;
  v:=ai_knowledge.find_learning_identity_v1(c,fact);
  if v->>'status' is distinct from 'ok' or jsonb_array_length(v->'approved') is distinct from 2 or jsonb_array_length(v->'pending') is distinct from 1 or (select count(*) from jsonb_array_elements(v->'approved') x where x->'exact'='true'::jsonb)<>1 then raise exception 'STOP: indexed identity matrix'; end if;
  v:=ai_knowledge.find_learning_identity_v1(c,'verification 10:00');
  if jsonb_array_length(v->'approved') is distinct from 1 or jsonb_array_length(v->'pending') is distinct from 1 then raise exception 'STOP: numeric/current revision separation'; end if;
  for i in 1..51 loop
   rid:=gen_random_uuid(); insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(rid,c,req,'entry','create',jsonb_build_object('format','learning_fact_v3','fact',jsonb_build_object('evidence','overflow probe')),'owner','owner','pending',rid);
  end loop;
  if ai_knowledge.find_learning_identity_v1(c,'overflow probe') is distinct from '{"status":"overflow"}'::jsonb then raise exception 'STOP: overflow must not become a miss'; end if;
  rid:=gen_random_uuid(); insert into ai_knowledge.change_items(id,client_id,change_request_id,target_type,operation,proposed_snapshot,proposed_minimum_role,required_approval_role,status,idempotency_key) values(rid,c,req,'entry','create','{"format":"unknown"}'::jsonb,'owner','owner','pending',rid);
  if ai_knowledge.find_learning_identity_v1(c,fact) is distinct from '{"status":"unsupported_pending"}'::jsonb then raise exception 'STOP: unsupported pending must not become a miss'; end if;
  raise exception 'intentional identity rollback' using errcode='P05E3';
 exception when sqlstate 'P05E3' then null;
 end;
 if exists(select 1 from ai_knowledge.categories) or exists(select 1 from ai_knowledge.category_revisions) or exists(select 1 from ai_knowledge.knowledge_entries) or exists(select 1 from ai_knowledge.knowledge_revisions) or exists(select 1 from ai_knowledge.change_requests) or exists(select 1 from ai_knowledge.change_items) or baseline<>(select count(*) from ai_billing.requests) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: persistent probe rows or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 05E-3A SQL PASS' as result,(select count(*) from ai_knowledge.change_items) as change_items, (select count(*) from ai_knowledge.knowledge_entries) as knowledge_entries, 3 as verified_indexes;
