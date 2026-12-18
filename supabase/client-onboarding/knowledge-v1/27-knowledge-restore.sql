-- STEP 06E-2 | __CLIENT_ID__ | root-server version list of one approved knowledge entry and restore of an earlier revision.
-- A restore never edits or deletes a revision: it appends a copy of the chosen revision as the newest one (CAS on the current revision).
-- Install while service requests are idle. Do not rerun after PASS.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_restore_exec'; w text:=c||'_conv_write';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 -- Duplicate-run guard: every object this step creates must be absent.
 if exists(select 1 from pg_roles where rolname=e) or to_regprocedure('ai_knowledge.read_knowledge_revisions_v1(text,uuid)') is not null or to_regprocedure('ai_knowledge.restore_knowledge_revision_v1(text,uuid,integer,integer,uuid,uuid)') is not null or exists(select 1 from pg_policies where schemaname='ai_knowledge' and policyname like 'knowledge\_restore\_%') or to_regclass('ai_knowledge.knowledge_restore_once_idx') is not null then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 -- 06D-2/06E-1 must be installed: restores share the approval lock and history shows the current pointer they move.
 if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb)') and p.prosecdef and r.rolname=c||'_approve_exec' and has_function_privilege(w,p.oid,'EXECUTE'))
  or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.read_review_history_detail_v1(text,text,uuid)') and p.prosecdef and r.rolname=c||'_history_exec' and has_function_privilege(w,p.oid,'EXECUTE')) then raise exception 'STOP: previous review steps required'; end if;
 -- Index helper the executor runs when it writes a revision: pure, invoker function only.
 if not exists(select 1 from pg_proc p where p.oid=to_regprocedure('ai_knowledge.learning_search_tokens_v1(text,boolean)') and not p.prosecdef and p.provolatile='i') or to_regclass('ai_knowledge.learning_search_gin_idx') is null or to_regclass('ai_knowledge.learning_identity_revision_idx') is null then raise exception 'STOP: expected index helpers missing'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: existing writer direct access'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||c,0));
 lock table ai_knowledge.audit_events,ai_knowledge.categories,ai_knowledge.category_revisions,ai_knowledge.knowledge_entries,ai_knowledge.knowledge_revisions in share row exclusive mode;
 -- Restore records left by an earlier install (after a rollback) stay as history; the unique index below re-validates them.
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage,create on schema ai_knowledge to %I',e);
 -- Reads are tenant-wide with narrow columns (an updated row must stay visible to the executor's own SELECT policy).
 execute format('create policy knowledge_restore_read on ai_knowledge.knowledge_entries for select to %I using(client_id=%L)',e,c);
 execute format('create policy knowledge_restore_update on ai_knowledge.knowledge_entries for update to %I using(client_id=%L and status=''active'' and current_revision_no is not null) with check(client_id=%L and status=''active'' and current_revision_no>1)',e,c,c);
 execute format('create policy knowledge_restore_read on ai_knowledge.knowledge_revisions for select to %I using(client_id=%L)',e,c);
 execute format('create policy knowledge_restore_insert on ai_knowledge.knowledge_revisions for insert to %I with check(client_id=%L and revision_no>1 and approved_by is not null and approved_at is not null)',e,c);
 execute format('create policy knowledge_restore_read on ai_knowledge.categories for select to %I using(client_id=%L)',e,c);
 execute format('create policy knowledge_restore_read on ai_knowledge.category_revisions for select to %I using(client_id=%L)',e,c);
 execute format('create policy knowledge_restore_read on ai_knowledge.audit_events for select to %I using(client_id=%L and action=''knowledge.revision.restore'')',e,c);
 execute format('create policy knowledge_restore_insert on ai_knowledge.audit_events for insert to %I with check(client_id=%L and actor_user_id is not null and result=''success'' and action=''knowledge.revision.restore'' and target_type=''knowledge_entry'')',e,c);
end; $$;
grant select(client_id,id,category_id,current_revision_no,status) on ai_knowledge.knowledge_entries to __CLIENT_ID___restore_exec;
grant update(current_revision_no,updated_at) on ai_knowledge.knowledge_entries to __CLIENT_ID___restore_exec;
grant select(client_id,entry_id,revision_no,title,content,attributes,minimum_role,source_message_id,approved_by,approved_at) on ai_knowledge.knowledge_revisions to __CLIENT_ID___restore_exec;
grant insert(client_id,entry_id,revision_no,title,content,attributes,minimum_role,source_message_id,approved_by,approved_at) on ai_knowledge.knowledge_revisions to __CLIENT_ID___restore_exec;
grant select(client_id,id,current_revision_no,status) on ai_knowledge.categories to __CLIENT_ID___restore_exec;
grant select(client_id,category_id,revision_no,name) on ai_knowledge.category_revisions to __CLIENT_ID___restore_exec;
grant select(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata,created_at) on ai_knowledge.audit_events to __CLIENT_ID___restore_exec;
grant insert(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata) on ai_knowledge.audit_events to __CLIENT_ID___restore_exec;
grant execute on function ai_knowledge.learning_search_tokens_v1(text,boolean) to __CLIENT_ID___restore_exec;
-- One restore per request ID: a retried request finds its own record instead of restoring twice.
create unique index knowledge_restore_once_idx on ai_knowledge.audit_events(client_id,correlation_id) where action='knowledge.revision.restore';
-- A trusted server must authorize platform root before invoking. No caller-supplied role or status.
-- Every revision of one active or archived entry, newest first, with the restore records that produced them.
create function ai_knowledge.read_knowledge_revisions_v1(p_client text,p_entry_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare q record; v record; n bigint; bytes bigint; revs jsonb:='[]'::jsonb; result jsonb; cat_name text; restored jsonb;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_entry_id is null then return '{"status":"invalid"}'::jsonb; end if;
 select x.category_id,x.current_revision_no,x.status into q from ai_knowledge.knowledge_entries x where x.client_id=p_client and x.id=p_entry_id;
 if not found or q.status='draft' or q.current_revision_no is null then return '{"status":"not_found"}'::jsonb; end if;
 -- Look ahead before constructing JSON. No truncated list can masquerade as the complete history.
 select count(*) into n from (select 1 from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=p_entry_id limit 101) bounded;
 if n>100 then return '{"status":"too_large"}'::jsonb; end if;
 if n=0 or not exists(select 1 from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=p_entry_id and x.revision_no=q.current_revision_no) then return '{"status":"invalid"}'::jsonb; end if;
 select sum(octet_length(x.title)::bigint+octet_length(x.content)::bigint) into bytes from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=p_entry_id;
 if bytes is null or bytes>196608 then return '{"status":"too_large"}'::jsonb; end if;
 select r.name into cat_name from ai_knowledge.categories g join ai_knowledge.category_revisions r on r.client_id=g.client_id and r.category_id=g.id and r.revision_no=g.current_revision_no where g.client_id=p_client and g.id=q.category_id;
 for v in select x.revision_no,x.title,x.content,x.minimum_role,x.approved_by,x.approved_at from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=p_entry_id order by x.revision_no desc loop
  if v.approved_by is null or v.approved_at is null or not isfinite(v.approved_at) or v.approved_at<'1000-01-01T00:00:00Z'::timestamptz or v.approved_at>='10000-01-01T00:00:00Z'::timestamptz then return '{"status":"invalid"}'::jsonb; end if;
  restored:=null;
  -- Only a well-formed restore record for this exact revision counts; anything else is reported as an ordinary revision.
  select jsonb_build_object('revisionNo',(a.metadata->>'restoredRevision')::integer,'fromRevisionNo',(a.metadata->>'fromRevision')::integer) into restored from ai_knowledge.audit_events a
   where a.client_id=p_client and a.action='knowledge.revision.restore' and a.target_type='knowledge_entry' and a.target_id=p_entry_id::text and a.result='success'
   and jsonb_typeof(a.metadata->'newRevision')='number' and a.metadata->>'newRevision'=v.revision_no::text and jsonb_typeof(a.metadata->'restoredRevision')='number' and a.metadata->>'restoredRevision' ~ '^[1-9][0-9]{0,8}$' and jsonb_typeof(a.metadata->'fromRevision')='number' and a.metadata->>'fromRevision' ~ '^[1-9][0-9]{0,8}$'
   order by a.created_at desc limit 1;
  revs:=revs||jsonb_build_array(jsonb_build_object('revisionNo',v.revision_no,'title',v.title,'content',v.content,'minimumRole',v.minimum_role,'approvedBy',v.approved_by,
   'approvedAt',to_char(v.approved_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'restoredFrom',restored));
 end loop;
 result:=jsonb_build_object('status','ok','entry',jsonb_build_object('entryId',p_entry_id,'status',q.status,'currentRevisionNo',q.current_revision_no,'categoryName',cat_name,'revisions',revs));
 if octet_length(result::text)>262144 then return '{"status":"too_large"}'::jsonb; end if;
 return result;
end; $$;
revoke all on function ai_knowledge.read_knowledge_revisions_v1(text,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.read_knowledge_revisions_v1(text,uuid) owner to __CLIENT_ID___restore_exec;
grant execute on function ai_knowledge.read_knowledge_revisions_v1(text,uuid) to __CLIENT_ID___conv_write;
-- Restore: the current revision must still be the one the approver saw (CAS). The chosen earlier revision is copied as
-- revision current+1 (title, content, attributes, minimum role, source), approved by the actor now. Nothing is deleted.
-- Pending proposals compared with the old pointer become stale through the existing approval checks.
create function ai_knowledge.restore_knowledge_revision_v1(p_client text,p_entry_id uuid,p_expected_revision integer,p_restore_revision integer,p_actor uuid,p_request_id uuid) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare q record; v record; cur record; done record; ts timestamptz; changed bigint; rev integer; digest text;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_entry_id is null or p_expected_revision is null or p_expected_revision<1 or p_restore_revision is null or p_restore_revision<1 or p_actor is null or p_request_id is null then return '{"status":"invalid"}'::jsonb; end if;
 if current_setting('transaction_isolation')<>'read committed' then return '{"status":"invalid"}'::jsonb; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_knowledge:learning-mutation:v1:'||p_client,0));
 select a.target_id,a.metadata into done from ai_knowledge.audit_events a where a.client_id=p_client and a.action='knowledge.revision.restore' and a.correlation_id=p_request_id;
 if found then
  if done.target_id=p_entry_id::text and done.metadata->>'fromRevision'=p_expected_revision::text and done.metadata->>'restoredRevision'=p_restore_revision::text then return jsonb_build_object('status','ok','result','already_done','revisionNo',(done.metadata->>'newRevision')::integer); end if;
  return '{"status":"invalid"}'::jsonb;
 end if;
 -- No FOR UPDATE: under RLS it would hide archived rows. The tenant lock serializes knowledge writers and the pointer update below is a CAS.
 select x.category_id,x.current_revision_no,x.status into q from ai_knowledge.knowledge_entries x where x.client_id=p_client and x.id=p_entry_id;
 if not found or q.status='draft' or q.current_revision_no is null then return '{"status":"not_found"}'::jsonb; end if;
 if q.status<>'active' then return '{"status":"stale","reason":"status"}'::jsonb; end if;
 if q.current_revision_no is distinct from p_expected_revision then return jsonb_build_object('status','stale','reason','revision','currentRevisionNo',q.current_revision_no); end if;
 if p_restore_revision>=q.current_revision_no or q.current_revision_no>=2147483647 then return '{"status":"not_restorable","reason":"revision"}'::jsonb; end if;
 select x.title,x.content,x.attributes,x.minimum_role,x.source_message_id,x.approved_at into v from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=p_entry_id and x.revision_no=p_restore_revision;
 if not found or v.approved_at is null then return '{"status":"not_restorable","reason":"revision"}'::jsonb; end if;
 select x.content,x.title,x.minimum_role,x.attributes into cur from ai_knowledge.knowledge_revisions x where x.client_id=p_client and x.entry_id=p_entry_id and x.revision_no=q.current_revision_no;
 if not found then return '{"status":"invalid"}'::jsonb; end if;
 if cur.content=v.content and cur.title=v.title and cur.minimum_role=v.minimum_role and cur.attributes=v.attributes then return '{"status":"not_restorable","reason":"same"}'::jsonb; end if;
 -- The entry's category must still be active with an approved revision.
 if not exists(select 1 from ai_knowledge.categories g where g.client_id=p_client and g.id=q.category_id and g.status='active' and g.current_revision_no is not null) then return '{"status":"stale","reason":"category"}'::jsonb; end if;
 -- Same normalization as the identity index: restoring must not duplicate another entry's current approved text.
 digest:=md5(btrim(regexp_replace(normalize(v.content,NFC) collate "C",'[[:space:]]+',' ','g')));
 if exists(select 1 from ai_knowledge.knowledge_revisions x join ai_knowledge.knowledge_entries e on e.client_id=x.client_id and e.id=x.entry_id and e.current_revision_no=x.revision_no where x.client_id=p_client and e.status='active' and e.id<>p_entry_id and md5(btrim(regexp_replace(normalize(x.content,NFC) collate "C",'[[:space:]]+',' ','g')))=digest) then return '{"status":"stale","reason":"duplicate"}'::jsonb; end if;
 ts:=clock_timestamp(); rev:=q.current_revision_no+1;
 insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,attributes,minimum_role,source_message_id,approved_by,approved_at) values(p_client,p_entry_id,rev,v.title,v.content,v.attributes,v.minimum_role,v.source_message_id,p_actor,ts);
 update ai_knowledge.knowledge_entries x set current_revision_no=rev,updated_at=ts where x.client_id=p_client and x.id=p_entry_id and x.status='active' and x.current_revision_no=p_expected_revision;
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Knowledge restore pointer mismatch' using errcode='40001'; end if;
 -- Metadata holds revision numbers only, never text.
 insert into ai_knowledge.audit_events(client_id,actor_user_id,action,target_type,target_id,correlation_id,result,metadata)
  values(p_client,p_actor,'knowledge.revision.restore','knowledge_entry',p_entry_id::text,p_request_id,'success',jsonb_build_object('fromRevision',p_expected_revision,'restoredRevision',p_restore_revision,'newRevision',rev));
 return jsonb_build_object('status','ok','result','restored','revisionNo',rev);
end; $$;
revoke all on function ai_knowledge.restore_knowledge_revision_v1(text,uuid,integer,integer,uuid,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_knowledge.restore_knowledge_revision_v1(text,uuid,integer,integer,uuid,uuid) owner to __CLIENT_ID___restore_exec;
revoke create on schema ai_knowledge from __CLIENT_ID___restore_exec;
grant execute on function ai_knowledge.restore_knowledge_revision_v1(text,uuid,integer,integer,uuid,uuid) to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_restore_exec'; w text:=c||'_conv_write';
 f1 regprocedure:='ai_knowledge.read_knowledge_revisions_v1(text,uuid)'::regprocedure; f2 regprocedure:='ai_knowledge.restore_knowledge_revision_v1(text,uuid,integer,integer,uuid,uuid)'::regprocedure;
 actor uuid:=gen_random_uuid(); other uuid:=gen_random_uuid(); ec uuid:=gen_random_uuid(); e1 uuid:=gen_random_uuid(); e2 uuid:=gen_random_uuid(); e3 uuid:=gen_random_uuid(); k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid();
 tok constant text:=' #'||replace(gen_random_uuid()::text,'-',''); t0 timestamptz:='2020-01-01T00:00:00Z'; before_rows jsonb; after_rows jsonb; v jsonb; r jsonb;
begin
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,w)) or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) then raise exception 'STOP: unsafe restore executor'; end if;
 if (select count(*) from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid in (f1,f2) and a.rolname=e and p.prosecdef and p.provolatile=(case when p.oid=f1 then 's' else 'v' end) and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) z(x))) and has_function_privilege(w,p.oid,'EXECUTE'))<>2
  or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid in (f1,f2) and a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (a.grantee<>p.proowner and a.is_grantable))) then raise exception 'STOP: restore function grants'; end if;
 -- Executor: no table-wide privilege, no delete, no references, only the listed columns.
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and (has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'REFERENCES') or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: excessive restore grants'; end if;
 if exists(select 1 from pg_attribute a join pg_class x on x.oid=a.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_knowledge' and x.relkind='r' and a.attnum>0 and not a.attisdropped and (
   has_column_privilege(e,x.oid,a.attnum,'SELECT') is distinct from (case x.relname when 'knowledge_entries' then a.attname in ('client_id','id','category_id','current_revision_no','status') when 'knowledge_revisions' then a.attname in ('client_id','entry_id','revision_no','title','content','attributes','minimum_role','source_message_id','approved_by','approved_at') when 'categories' then a.attname in ('client_id','id','current_revision_no','status') when 'category_revisions' then a.attname in ('client_id','category_id','revision_no','name') when 'audit_events' then a.attname in ('client_id','actor_user_id','action','target_type','target_id','correlation_id','result','metadata','created_at') else false end)
   or has_column_privilege(e,x.oid,a.attnum,'UPDATE') is distinct from (x.relname='knowledge_entries' and a.attname in ('current_revision_no','updated_at'))
   or has_column_privilege(e,x.oid,a.attnum,'INSERT') is distinct from (case x.relname when 'knowledge_revisions' then a.attname in ('client_id','entry_id','revision_no','title','content','attributes','minimum_role','source_message_id','approved_by','approved_at') when 'audit_events' then a.attname in ('client_id','actor_user_id','action','target_type','target_id','correlation_id','result','metadata') else false end))) then raise exception 'STOP: restore column grants'; end if;
 if (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)])<>8 or (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)] and p.polname like 'knowledge\_restore\_%')<>8
  or not exists(select 1 from pg_index where indexrelid=to_regclass('ai_knowledge.knowledge_restore_once_idx') and indisunique and indisvalid and indisready) or not has_function_privilege(e,'ai_knowledge.learning_search_tokens_v1(text,boolean)','EXECUTE') then raise exception 'STOP: restore policies'; end if;
 -- Other executors keep their own functions only.
 if exists(select 1 from pg_roles a cross join unnest(array[f1,f2]) z(f) where a.rolname in (c||'_review_exec',c||'_detail_exec',c||'_compare_exec',c||'_decide_exec',c||'_approve_exec',c||'_history_exec',c||'_conv_exec') and has_function_privilege(a.oid,z.f,'EXECUTE')) then raise exception 'STOP: restore function shared'; end if;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  -- Privileged synthetic fixture, rolled back below; restores run through executor ownership.
  -- Every text carries a random token so existing approved knowledge can never collide with it.
  insert into ai_knowledge.categories(id,client_id,key,status) values(ec,c,'verification-restore'||tok,'draft');
  insert into ai_knowledge.category_revisions(client_id,category_id,revision_no,name,minimum_role,approved_by,approved_at) values(c,ec,1,'진료 안내'||tok,'public',other,t0);
  update ai_knowledge.categories set current_revision_no=1,status='active' where id=ec;
  insert into ai_knowledge.knowledge_entries(id,client_id,category_id,status) values(e1,c,ec,'draft'),(e2,c,ec,'draft'),(e3,c,ec,'draft');
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values
   (c,e1,1,'진료 안내'||tok,'평일 오전 9시 진료'||tok,'public',other,t0),(c,e1,2,'진료 안내'||tok,'평일 오전 10시 진료'||tok,'staff',other,t0),
   (c,e2,1,'주차 안내'||tok,'주차 2시간 무료'||tok,'public',other,t0),(c,e3,1,'휴진 안내'||tok,'일요일 휴진'||tok,'public',other,t0);
  update ai_knowledge.knowledge_entries set current_revision_no=case when id=e1 then 2 else 1 end,status='active' where id in (e1,e2,e3);
  update ai_knowledge.knowledge_entries set status='archived' where id=e3;
  -- List: newest first, current pointer, no restore record yet.
  v:=ai_knowledge.read_knowledge_revisions_v1(c,e1);
  if v->>'status' is distinct from 'ok' or v#>'{entry,currentRevisionNo}' is distinct from '2'::jsonb or v#>>'{entry,status}' is distinct from 'active' or v#>>'{entry,categoryName}' is distinct from '진료 안내'||tok or jsonb_array_length(v#>'{entry,revisions}')<>2
   or v#>'{entry,revisions,0,revisionNo}' is distinct from '2'::jsonb or v#>>'{entry,revisions,1,content}' is distinct from '평일 오전 9시 진료'||tok or v#>'{entry,revisions,1,restoredFrom}' is distinct from 'null'::jsonb or v#>>'{entry,revisions,1,approvedBy}' is distinct from other::text then raise exception 'STOP: revision list (%)',v; end if;
  if ai_knowledge.read_knowledge_revisions_v1(c,gen_random_uuid()) is distinct from '{"status":"not_found"}'::jsonb or ai_knowledge.read_knowledge_revisions_v1(c||'_other',e1) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_knowledge_revisions_v1(c,null) is distinct from '{"status":"invalid"}'::jsonb or ai_knowledge.read_knowledge_revisions_v1(c,e3)->>'status' is distinct from 'ok' then raise exception 'STOP: revision list input'; end if;
  -- Refusals change nothing: wrong CAS, current or newer revision, missing revision, archived entry, foreign tenant, bad input.
  if ai_knowledge.restore_knowledge_revision_v1(c,e1,1,1,actor,gen_random_uuid()) is distinct from '{"status":"stale","reason":"revision","currentRevisionNo":2}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c,e1,2,2,actor,gen_random_uuid()) is distinct from '{"status":"not_restorable","reason":"revision"}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c,e1,2,3,actor,gen_random_uuid()) is distinct from '{"status":"not_restorable","reason":"revision"}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c,e3,1,1,actor,gen_random_uuid()) is distinct from '{"status":"stale","reason":"status"}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c,gen_random_uuid(),2,1,actor,gen_random_uuid()) is distinct from '{"status":"not_found"}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c||'_other',e1,2,1,actor,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c,e1,2,0,actor,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c,e1,2,1,null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_knowledge.restore_knowledge_revision_v1(c,e1,2,1,actor,null) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: restore refusals'; end if;
  if exists(select 1 from ai_knowledge.audit_events where action='knowledge.revision.restore' and target_id in (e1::text,e3::text)) or (select current_revision_no from ai_knowledge.knowledge_entries where id=e1)<>2 then raise exception 'STOP: refusal wrote'; end if;
  -- Duplicate of another entry's current text is refused.
  update ai_knowledge.knowledge_entries set current_revision_no=null,status='draft' where id=e2;
  insert into ai_knowledge.knowledge_revisions(client_id,entry_id,revision_no,title,content,minimum_role,approved_by,approved_at) values(c,e2,2,'주차 안내'||tok,' 평일  오전 9시 진료'||tok,'public',other,t0);
  update ai_knowledge.knowledge_entries set current_revision_no=2,status='active' where id=e2;
  if ai_knowledge.restore_knowledge_revision_v1(c,e1,2,1,actor,gen_random_uuid()) is distinct from '{"status":"stale","reason":"duplicate"}'::jsonb then raise exception 'STOP: restore duplicate'; end if;
  update ai_knowledge.knowledge_entries set current_revision_no=1 where id=e2;
  -- Restore revision 1: appended as revision 3, pointer moved, audit with numbers only, revision 1 and 2 unchanged.
  r:=ai_knowledge.restore_knowledge_revision_v1(c,e1,2,1,actor,k1);
  if r is distinct from '{"status":"ok","result":"restored","revisionNo":3}'::jsonb then raise exception 'STOP: restore (%)',r; end if;
  if (select current_revision_no from ai_knowledge.knowledge_entries where id=e1)<>3 or (select count(*) from ai_knowledge.knowledge_revisions where entry_id=e1)<>3
   or not exists(select 1 from ai_knowledge.knowledge_revisions where entry_id=e1 and revision_no=3 and title='진료 안내'||tok and content='평일 오전 9시 진료'||tok and minimum_role='public' and approved_by=actor and approved_at>t0)
   or not exists(select 1 from ai_knowledge.knowledge_revisions where entry_id=e1 and revision_no=2 and content='평일 오전 10시 진료'||tok and minimum_role='staff' and approved_by=other)
   or (select metadata from ai_knowledge.audit_events where correlation_id=k1 and action='knowledge.revision.restore' and target_type='knowledge_entry' and target_id=e1::text and actor_user_id=actor and result='success') is distinct from '{"fromRevision":2,"restoredRevision":1,"newRevision":3}'::jsonb then raise exception 'STOP: restore write'; end if;
  -- Retry with the same request ID returns the earlier result; a different restore with it is refused.
  if ai_knowledge.restore_knowledge_revision_v1(c,e1,2,1,actor,k1) is distinct from '{"status":"ok","result":"already_done","revisionNo":3}'::jsonb or ai_knowledge.restore_knowledge_revision_v1(c,e1,3,2,actor,k1) is distinct from '{"status":"invalid"}'::jsonb
   or (select count(*) from ai_knowledge.knowledge_revisions where entry_id=e1)<>3 then raise exception 'STOP: restore retry'; end if;
  -- Identical to the current revision: nothing to restore.
  if ai_knowledge.restore_knowledge_revision_v1(c,e1,3,1,actor,gen_random_uuid()) is distinct from '{"status":"not_restorable","reason":"same"}'::jsonb then raise exception 'STOP: restore same'; end if;
  v:=ai_knowledge.read_knowledge_revisions_v1(c,e1);
  if v#>'{entry,currentRevisionNo}' is distinct from '3'::jsonb or v#>'{entry,revisions,0,restoredFrom}' is distinct from '{"revisionNo":1,"fromRevisionNo":2}'::jsonb or v#>>'{entry,revisions,0,approvedBy}' is distinct from actor::text or v#>'{entry,revisions,1,restoredFrom}' is distinct from 'null'::jsonb then raise exception 'STOP: restored list (%)',v; end if;
  -- Restore forward again (revision 2 as 4) proves the chain keeps every revision.
  if ai_knowledge.restore_knowledge_revision_v1(c,e1,3,2,actor,k2) is distinct from '{"status":"ok","result":"restored","revisionNo":4}'::jsonb or (select minimum_role from ai_knowledge.knowledge_revisions where entry_id=e1 and revision_no=4)<>'staff' then raise exception 'STOP: restore chain'; end if;
  -- An archived category blocks a restore.
  update ai_knowledge.categories set status='archived' where id=ec;
  if ai_knowledge.restore_knowledge_revision_v1(c,e1,4,1,actor,gen_random_uuid()) is distinct from '{"status":"stale","reason":"category"}'::jsonb then raise exception 'STOP: restore category'; end if;
  raise exception 'intentional knowledge restore rollback' using errcode='P0615';
 exception when sqlstate 'P0615' then null;
 end;
 select jsonb_build_array((select count(*) from ai_knowledge.conversations),(select count(*) from ai_knowledge.conversation_messages),(select count(*) from ai_knowledge.change_requests),(select count(*) from ai_knowledge.change_items),(select count(*) from ai_knowledge.approval_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_knowledge.categories),(select count(*) from ai_knowledge.category_revisions),(select count(*) from ai_knowledge.knowledge_entries),(select count(*) from ai_knowledge.knowledge_revisions),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: restore fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 06E-2 SQL PASS' as result,2 as verified_restore_rpcs,8 as restore_policies,0 as persistent_fixture_rows;
