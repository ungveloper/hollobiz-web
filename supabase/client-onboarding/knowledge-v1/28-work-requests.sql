-- STEP 09-1 | __CLIENT_ID__ | customer work requests (inquiry, booking request, task): intake, status processing and history.
-- New schema ai_work with two tables. No AI, billing, knowledge or external sending. Install while service requests are idle. Do not rerun after PASS.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_work_exec'; w text:=c||'_conv_write';
begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id=c and schema_version=1 and migration_checksum='91980352a2c33002f400b05900780fbd02f06dc2a8664425adf6ebe27eeefed0') or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: wrong tenant or installation'; end if;
 -- Duplicate-run guard: every object this step creates must be absent.
 if to_regnamespace('ai_work') is not null or exists(select 1 from pg_roles where rolname=e) then raise exception 'STOP: already installed or unexpected state'; end if;
 if not exists(select 1 from pg_roles where rolname=w and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=w) or has_schema_privilege(w,'ai_knowledge','CREATE') then raise exception 'STOP: unsafe existing writer'; end if;
 -- The server reaches this tenant through the existing writer role only (05); a fresh install adds its login later (06).
 if not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_knowledge.record_completed_turn_v1(text,uuid,uuid,uuid,uuid,text,text,text,uuid)') and p.prosecdef and r.rolname=c||'_conv_exec' and has_function_privilege(w,p.oid,'EXECUTE')) then raise exception 'STOP: conversation writer required'; end if;
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
end; $$;
create schema ai_work;
revoke all on schema ai_work from public,anon,authenticated,service_role,supabase_auth_admin;
-- One row per request. Text is what a member typed; it is shown as text only, never as HTML or instructions.
create table ai_work.work_requests (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'),
 kind text not null check(kind in ('inquiry','booking','task')),
 title text not null check(char_length(title) between 1 and 120 and title=btrim(title) and title !~ '[[:cntrl:]]'),
 details text not null default '' check(char_length(details)<=2000 and details !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'),
 due_date date check(due_date between '2000-01-01' and '2100-12-31'),
 status text not null default 'open' check(status in ('open','in_progress','done','cancelled')),
 created_by uuid not null, created_by_email text not null check(char_length(created_by_email) between 3 and 254),
 created_at timestamptz not null default clock_timestamp(), updated_at timestamptz not null default clock_timestamp(),
 version bigint not null default 1 check(version>0), unique(client_id,id)
);
-- Append-only processing record: creation and every status change, who did it and an optional note.
create table ai_work.work_request_events (
 id uuid primary key default gen_random_uuid(), client_id text not null check(client_id='__CLIENT_ID__'), request_id uuid not null,
 actor_user_id uuid not null, actor_email text not null check(char_length(actor_email) between 3 and 254), actor_role text not null check(actor_role in ('owner','admin','staff')),
 action text not null check(action in ('created','status_changed')), from_status text check(from_status in ('open','in_progress','done','cancelled')), to_status text not null check(to_status in ('open','in_progress','done','cancelled')),
 note text not null default '' check(char_length(note)<=500 and note !~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]'), correlation_id uuid not null, created_at timestamptz not null default clock_timestamp(),
 unique(client_id,id), unique(client_id,correlation_id), foreign key(client_id,request_id) references ai_work.work_requests(client_id,id),
 check((action='created' and from_status is null and to_status='open') or (action='status_changed' and from_status is not null and from_status<>to_status))
);
create index work_requests_list_idx on ai_work.work_requests(client_id,created_at desc,id desc);
create index work_requests_status_idx on ai_work.work_requests(client_id,status,created_at desc,id desc);
create index work_request_events_request_idx on ai_work.work_request_events(client_id,request_id,created_at,id);
alter table ai_work.work_requests enable row level security;
alter table ai_work.work_request_events enable row level security;
revoke all on ai_work.work_requests,ai_work.work_request_events from public,anon,authenticated,service_role,supabase_auth_admin;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_work_exec';
begin
 execute format('grant usage,create on schema ai_work to %I',e);
 execute format('create policy work_exec_read on ai_work.work_requests for select to %I using(client_id=%L)',e,c);
 execute format('create policy work_exec_insert on ai_work.work_requests for insert to %I with check(client_id=%L and status=''open'' and version=1)',e,c);
 execute format('create policy work_exec_update on ai_work.work_requests for update to %I using(client_id=%L) with check(client_id=%L and version>1)',e,c,c);
 execute format('create policy work_exec_read on ai_work.work_request_events for select to %I using(client_id=%L)',e,c);
 execute format('create policy work_exec_insert on ai_work.work_request_events for insert to %I with check(client_id=%L)',e,c);
end; $$;
grant select(client_id,id,kind,title,details,due_date,status,created_by,created_by_email,created_at,updated_at,version) on ai_work.work_requests to __CLIENT_ID___work_exec;
grant insert(client_id,id,kind,title,details,due_date,status,created_by,created_by_email,created_at,updated_at,version) on ai_work.work_requests to __CLIENT_ID___work_exec;
grant update(status,updated_at,version) on ai_work.work_requests to __CLIENT_ID___work_exec;
grant select(client_id,id,request_id,actor_user_id,actor_email,actor_role,action,from_status,to_status,note,correlation_id,created_at) on ai_work.work_request_events to __CLIENT_ID___work_exec;
grant insert(client_id,request_id,actor_user_id,actor_email,actor_role,action,from_status,to_status,note,correlation_id,created_at) on ai_work.work_request_events to __CLIENT_ID___work_exec;
-- A trusted server derives actor, email and role from the live customer session and membership before every call.
-- Role here is the customer membership role; public members never reach these functions.
-- List: newest first, optional status filter, cursor (createdAt, id), counts per status.
create function ai_work.list_work_requests_v1(p_client text,p_actor uuid,p_role text,p_status text,p_cursor_created timestamptz,p_cursor_id uuid,p_limit integer) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare v record; items jsonb:='[]'::jsonb; counts jsonb; n integer:=0; more boolean:=false;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_role is null or p_role not in ('owner','admin','staff') or (p_status is not null and p_status not in ('open','in_progress','done','cancelled'))
  or p_limit is null or p_limit<1 or p_limit>50 or ((p_cursor_created is null)<>(p_cursor_id is null)) or (p_cursor_created is not null and not isfinite(p_cursor_created)) then return '{"status":"invalid"}'::jsonb; end if;
 select jsonb_build_object('open',count(*) filter(where x.status='open'),'in_progress',count(*) filter(where x.status='in_progress'),'done',count(*) filter(where x.status='done'),'cancelled',count(*) filter(where x.status='cancelled')) into counts
  from ai_work.work_requests x where x.client_id=p_client;
 for v in select x.id,x.kind,x.title,x.due_date,x.status,x.created_by,x.created_by_email,x.created_at,x.updated_at,x.version from ai_work.work_requests x
  where x.client_id=p_client and (p_status is null or x.status=p_status) and (p_cursor_created is null or (x.created_at,x.id)<(p_cursor_created,p_cursor_id))
  order by x.created_at desc,x.id desc limit p_limit+1 loop
  n:=n+1;
  if n>p_limit then more:=true; exit; end if;
  items:=items||jsonb_build_array(jsonb_build_object('id',v.id,'kind',v.kind,'title',v.title,'dueDate',to_char(v.due_date,'YYYY-MM-DD'),'status',v.status,'createdByEmail',v.created_by_email,'mine',v.created_by=p_actor,
   'createdAt',to_char(v.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updatedAt',to_char(v.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',v.version::text));
 end loop;
 return jsonb_build_object('status','ok','items',items,'hasMore',more,'counts',counts);
end; $$;
revoke all on function ai_work.list_work_requests_v1(text,uuid,text,text,timestamptz,uuid,integer) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_work.list_work_requests_v1(text,uuid,text,text,timestamptz,uuid,integer) owner to __CLIENT_ID___work_exec;
grant execute on function ai_work.list_work_requests_v1(text,uuid,text,text,timestamptz,uuid,integer) to __CLIENT_ID___conv_write;
-- Status changes a member may make now. Owner and admin: any change. Staff: cancel own request while it is still open.
create function ai_work.allowed_work_statuses_v1(p_role text,p_mine boolean,p_status text) returns text[]
language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case
  when p_role in ('owner','admin') then case p_status when 'open' then array['in_progress','done','cancelled'] when 'in_progress' then array['done','cancelled','open'] when 'done' then array['open'] when 'cancelled' then array['open'] else array[]::text[] end
  when p_role='staff' and p_mine and p_status='open' then array['cancelled']
  else array[]::text[] end;
$$;
revoke all on function ai_work.allowed_work_statuses_v1(text,boolean,text) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_work.allowed_work_statuses_v1(text,boolean,text) owner to __CLIENT_ID___work_exec;
-- Detail: the request, its full processing record (oldest first, at most 200) and the changes this member may make.
create function ai_work.read_work_request_v1(p_client text,p_actor uuid,p_role text,p_id uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare q record; v record; events jsonb:='[]'::jsonb; n bigint;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_role is null or p_role not in ('owner','admin','staff') or p_id is null then return '{"status":"invalid"}'::jsonb; end if;
 select x.id,x.kind,x.title,x.details,x.due_date,x.status,x.created_by,x.created_by_email,x.created_at,x.updated_at,x.version into q from ai_work.work_requests x where x.client_id=p_client and x.id=p_id;
 if not found then return '{"status":"not_found"}'::jsonb; end if;
 select count(*) into n from (select 1 from ai_work.work_request_events x where x.client_id=p_client and x.request_id=p_id limit 201) bounded;
 if n>200 then return '{"status":"too_large"}'::jsonb; end if;
 for v in select x.actor_email,x.actor_role,x.action,x.from_status,x.to_status,x.note,x.created_at from ai_work.work_request_events x where x.client_id=p_client and x.request_id=p_id order by x.created_at,x.id loop
  events:=events||jsonb_build_array(jsonb_build_object('actorEmail',v.actor_email,'actorRole',v.actor_role,'action',v.action,'fromStatus',v.from_status,'toStatus',v.to_status,'note',v.note,
   'createdAt',to_char(v.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"')));
 end loop;
 return jsonb_build_object('status','ok','request',jsonb_build_object('id',q.id,'kind',q.kind,'title',q.title,'details',q.details,'dueDate',to_char(q.due_date,'YYYY-MM-DD'),'status',q.status,'createdByEmail',q.created_by_email,'mine',q.created_by=p_actor,
  'createdAt',to_char(q.created_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'updatedAt',to_char(q.updated_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),'version',q.version::text,
  'allowedStatuses',to_jsonb(ai_work.allowed_work_statuses_v1(p_role,q.created_by=p_actor,q.status)),'events',events));
end; $$;
revoke all on function ai_work.read_work_request_v1(text,uuid,text,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_work.read_work_request_v1(text,uuid,text,uuid) owner to __CLIENT_ID___work_exec;
grant execute on function ai_work.read_work_request_v1(text,uuid,text,uuid) to __CLIENT_ID___conv_write;
-- Create: one request per request ID (a retried request replays its result). At most 2000 unfinished requests per tenant.
create function ai_work.create_work_request_v1(p_client text,p_actor uuid,p_email text,p_role text,p_kind text,p_title text,p_details text,p_due_date date,p_request_id uuid) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare done record; rid uuid; ts timestamptz;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_email is null or char_length(p_email) not between 3 and 254 or p_role is null or p_role not in ('owner','admin','staff') or p_request_id is null
  or p_kind is null or p_kind not in ('inquiry','booking','task') or p_title is null or char_length(p_title) not between 1 and 120 or p_title<>btrim(p_title) or p_title ~ '[[:cntrl:]]'
  or p_details is null or char_length(p_details)>2000 or p_details ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' or (p_due_date is not null and p_due_date not between '2000-01-01' and '2100-12-31') then return '{"status":"invalid"}'::jsonb; end if;
 if current_setting('transaction_isolation')<>'read committed' then return '{"status":"invalid"}'::jsonb; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_work:mutation:v1:'||p_client,0));
 select x.request_id,x.action,x.actor_user_id into done from ai_work.work_request_events x where x.client_id=p_client and x.correlation_id=p_request_id;
 if found then
  if done.action='created' and done.actor_user_id=p_actor then return jsonb_build_object('status','ok','result','already_done','id',done.request_id); end if;
  return '{"status":"invalid"}'::jsonb;
 end if;
 if (select count(*) from (select 1 from ai_work.work_requests x where x.client_id=p_client and x.status in ('open','in_progress') limit 2000) bounded)>=2000 then return '{"status":"limit"}'::jsonb; end if;
 ts:=clock_timestamp(); rid:=gen_random_uuid();
 insert into ai_work.work_requests(client_id,id,kind,title,details,due_date,status,created_by,created_by_email,created_at,updated_at,version) values(p_client,rid,p_kind,p_title,p_details,p_due_date,'open',p_actor,p_email,ts,ts,1);
 insert into ai_work.work_request_events(client_id,request_id,actor_user_id,actor_email,actor_role,action,from_status,to_status,note,correlation_id,created_at) values(p_client,rid,p_actor,p_email,p_role,'created',null,'open','',p_request_id,ts);
 return jsonb_build_object('status','ok','result','created','id',rid);
end; $$;
revoke all on function ai_work.create_work_request_v1(text,uuid,text,text,text,text,text,date,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_work.create_work_request_v1(text,uuid,text,text,text,text,text,date,uuid) owner to __CLIENT_ID___work_exec;
grant execute on function ai_work.create_work_request_v1(text,uuid,text,text,text,text,text,date,uuid) to __CLIENT_ID___conv_write;
-- Status change: CAS on the version the member saw, allowed by role, recorded with an optional note. Nothing is deleted.
create function ai_work.change_work_request_status_v1(p_client text,p_actor uuid,p_email text,p_role text,p_id uuid,p_expected_version bigint,p_target text,p_note text,p_request_id uuid) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp set row_security=on as $$
declare done record; q record; ts timestamptz; changed bigint;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_actor is null or p_email is null or char_length(p_email) not between 3 and 254 or p_role is null or p_role not in ('owner','admin','staff') or p_id is null or p_request_id is null
  or p_expected_version is null or p_expected_version<1 or p_target is null or p_target not in ('open','in_progress','done','cancelled') or p_note is null or char_length(p_note)>500 or p_note ~ '[\x01-\x08\x0b\x0c\x0e-\x1f\x7f]' then return '{"status":"invalid"}'::jsonb; end if;
 if current_setting('transaction_isolation')<>'read committed' then return '{"status":"invalid"}'::jsonb; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_work:mutation:v1:'||p_client,0));
 select x.request_id,x.action,x.actor_user_id,x.to_status into done from ai_work.work_request_events x where x.client_id=p_client and x.correlation_id=p_request_id;
 if found then
  if done.action='status_changed' and done.request_id=p_id and done.actor_user_id=p_actor and done.to_status=p_target then
   return jsonb_build_object('status','ok','result','already_done','newStatus',p_target,'version',(select x.version::text from ai_work.work_requests x where x.client_id=p_client and x.id=p_id));
  end if;
  return '{"status":"invalid"}'::jsonb;
 end if;
 select x.status,x.created_by,x.version into q from ai_work.work_requests x where x.client_id=p_client and x.id=p_id;
 if not found then return '{"status":"not_found"}'::jsonb; end if;
 if q.version<>p_expected_version then return jsonb_build_object('status','stale','currentVersion',q.version::text,'currentStatus',q.status); end if;
 if not (p_target=any(ai_work.allowed_work_statuses_v1(p_role,q.created_by=p_actor,q.status))) then return '{"status":"not_allowed"}'::jsonb; end if;
 ts:=clock_timestamp();
 update ai_work.work_requests x set status=p_target,updated_at=ts,version=x.version+1 where x.client_id=p_client and x.id=p_id and x.version=p_expected_version;
 get diagnostics changed=row_count;
 if changed<>1 then raise exception 'Work request version mismatch' using errcode='40001'; end if;
 insert into ai_work.work_request_events(client_id,request_id,actor_user_id,actor_email,actor_role,action,from_status,to_status,note,correlation_id,created_at) values(p_client,p_id,p_actor,p_email,p_role,'status_changed',q.status,p_target,p_note,p_request_id,ts);
 return jsonb_build_object('status','ok','result','changed','newStatus',p_target,'version',(q.version+1)::text);
end; $$;
revoke all on function ai_work.change_work_request_status_v1(text,uuid,text,text,uuid,bigint,text,text,uuid) from public,anon,authenticated,service_role,supabase_auth_admin;
alter function ai_work.change_work_request_status_v1(text,uuid,text,text,uuid,bigint,text,text,uuid) owner to __CLIENT_ID___work_exec;
grant execute on function ai_work.change_work_request_status_v1(text,uuid,text,text,uuid,bigint,text,text,uuid) to __CLIENT_ID___conv_write;
revoke create on schema ai_work from __CLIENT_ID___work_exec;
grant usage on schema ai_work to __CLIENT_ID___conv_write;
do $$
declare c constant text:='__CLIENT_ID__'; e text:=c||'_work_exec'; w text:=c||'_conv_write';
 f1 regprocedure:='ai_work.list_work_requests_v1(text,uuid,text,text,timestamptz,uuid,integer)'::regprocedure; f2 regprocedure:='ai_work.read_work_request_v1(text,uuid,text,uuid)'::regprocedure;
 f3 regprocedure:='ai_work.create_work_request_v1(text,uuid,text,text,text,text,text,date,uuid)'::regprocedure; f4 regprocedure:='ai_work.change_work_request_status_v1(text,uuid,text,text,uuid,bigint,text,text,uuid)'::regprocedure;
 f5 regprocedure:='ai_work.allowed_work_statuses_v1(text,boolean,text)'::regprocedure;
 owner uuid:=gen_random_uuid(); staff uuid:=gen_random_uuid(); staff2 uuid:=gen_random_uuid(); k1 uuid:=gen_random_uuid(); k2 uuid:=gen_random_uuid(); k3 uuid:=gen_random_uuid();
 r1 uuid; r2 uuid; r3 uuid; v jsonb; r jsonb; before_rows jsonb; after_rows jsonb;
begin
 -- Executor: NOLOGIN, no memberships, no CREATE anywhere, no billing/platform schema, no knowledge table.
 if not exists(select 1 from pg_roles where rolname=e and not (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles a on a.oid=m.member where a.rolname in (e,w))
  or has_schema_privilege(e,'ai_work','CREATE') or has_schema_privilege(e,'ai_knowledge','USAGE') or has_schema_privilege(e,'ai_knowledge','CREATE') or exists(select 1 from pg_namespace n where n.nspname in ('ai_billing','platform') and has_schema_privilege(e,n.oid,'USAGE,CREATE')) then raise exception 'STOP: unsafe work executor'; end if;
 -- Writer: schema USAGE only, EXECUTE on exactly the four entry points, no table privilege.
 if has_schema_privilege(w,'ai_work','CREATE') or not has_schema_privilege(w,'ai_work','USAGE') or has_function_privilege(w,f5,'EXECUTE')
  or exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_work' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(w,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(w,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))) then raise exception 'STOP: writer work grants'; end if;
 if (select count(*) from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid in (f1,f2,f3,f4) and a.rolname=e and p.prosecdef and p.provolatile=(case when p.oid in (f1,f2) then 's' else 'v' end) and 'row_security=on'=any(p.proconfig) and 'search_path=pg_catalog,pg_temp'=any(array(select replace(x,' ','') from unnest(p.proconfig) z(x))) and has_function_privilege(w,p.oid,'EXECUTE'))<>4
  or not exists(select 1 from pg_proc p join pg_roles a on a.oid=p.proowner where p.oid=f5 and a.rolname=e and not p.prosecdef and p.provolatile='i')
  or exists(select 1 from pg_proc p cross join lateral aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a where p.oid in (f1,f2,f3,f4,f5) and a.privilege_type='EXECUTE' and (a.grantee not in (p.proowner,(select oid from pg_roles where rolname=w)) or (a.grantee<>p.proowner and a.is_grantable) or (p.oid=f5 and a.grantee<>p.proowner))) then raise exception 'STOP: work function grants'; end if;
 -- Nobody else can see or reach the schema: Supabase API roles and every other tenant role.
 if exists(select 1 from pg_roles a where (a.rolname in ('anon','authenticated','service_role','supabase_auth_admin') or a.rolname like c||'\_%') and a.rolname not in (e,w) and (has_schema_privilege(a.oid,'ai_work','USAGE,CREATE')
  or exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_work' and x.relkind='r' and (has_table_privilege(a.oid,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(a.oid,x.oid,'SELECT,INSERT,UPDATE,REFERENCES'))))) then raise exception 'STOP: work schema exposed'; end if;
 if exists(select 1 from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_work' and x.relkind='r' and (not x.relrowsecurity or has_table_privilege(e,x.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(e,x.oid,'REFERENCES')))
  or (select count(*) from pg_class x join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_work' and x.relkind='r')<>2 then raise exception 'STOP: work tables'; end if;
 if exists(select 1 from pg_attribute a join pg_class x on x.oid=a.attrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_work' and x.relkind='r' and a.attnum>0 and not a.attisdropped and (
   has_column_privilege(e,x.oid,a.attnum,'SELECT') is distinct from (case x.relname when 'work_requests' then a.attname in ('client_id','id','kind','title','details','due_date','status','created_by','created_by_email','created_at','updated_at','version') else a.attname in ('client_id','id','request_id','actor_user_id','actor_email','actor_role','action','from_status','to_status','note','correlation_id','created_at') end)
   or has_column_privilege(e,x.oid,a.attnum,'INSERT') is distinct from (case x.relname when 'work_requests' then a.attname in ('client_id','id','kind','title','details','due_date','status','created_by','created_by_email','created_at','updated_at','version') else a.attname in ('client_id','request_id','actor_user_id','actor_email','actor_role','action','from_status','to_status','note','correlation_id','created_at') end)
   or has_column_privilege(e,x.oid,a.attnum,'UPDATE') is distinct from (x.relname='work_requests' and a.attname in ('status','updated_at','version')))) then raise exception 'STOP: work column grants'; end if;
 if (select count(*) from pg_policy p where p.polroles=array[(select oid from pg_roles where rolname=e)])<>5 or (select count(*) from pg_policy p join pg_class x on x.oid=p.polrelid join pg_namespace n on n.oid=x.relnamespace where n.nspname='ai_work')<>5 then raise exception 'STOP: work policies'; end if;
 select jsonb_build_array((select count(*) from ai_work.work_requests),(select count(*) from ai_work.work_request_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_billing.requests)) into before_rows;
 begin
  -- Synthetic fixture through the functions themselves, rolled back below.
  if ai_work.list_work_requests_v1(c,owner,'owner',null,null,null,20) is distinct from '{"status":"ok","items":[],"hasMore":false,"counts":{"open":0,"in_progress":0,"done":0,"cancelled":0}}'::jsonb then raise exception 'STOP: empty list'; end if;
  -- Refusals: foreign tenant, public role, bad text, bad limit or cursor.
  if ai_work.create_work_request_v1(c||'_other',staff,'s@example.com','staff','task','할 일','',null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.create_work_request_v1(c,staff,'s@example.com','public','task','할 일','',null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.create_work_request_v1(c,staff,'s@example.com','staff','task',' 앞뒤 공백 ','',null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.create_work_request_v1(c,staff,'s@example.com','staff','task','줄'||chr(10)||'바꿈','',null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.create_work_request_v1(c,staff,'s@example.com','staff','task',repeat('가',121),'',null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.create_work_request_v1(c,staff,'s@example.com','staff','task','할 일',repeat('가',2001),null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.create_work_request_v1(c,staff,'s@example.com','staff','order','할 일','',null,gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.list_work_requests_v1(c,owner,'public',null,null,null,20) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.list_work_requests_v1(c,owner,'owner',null,null,null,51) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.list_work_requests_v1(c,owner,'owner',null,now(),null,20) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.list_work_requests_v1(c,owner,'owner','closed',null,null,20) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: input refusals'; end if;
  if exists(select 1 from ai_work.work_requests) then raise exception 'STOP: refusal wrote'; end if;
  -- Create three requests; a retry with the same request ID replays instead of creating twice.
  r:=ai_work.create_work_request_v1(c,staff,'s@example.com','staff','inquiry','주차 문의','주차 가능 여부 확인'||chr(10)||'회신 필요','2030-01-15',k1);
  if r->>'status' is distinct from 'ok' or r->>'result' is distinct from 'created' then raise exception 'STOP: create (%)',r; end if;
  r1:=(r->>'id')::uuid;
  if ai_work.create_work_request_v1(c,staff,'s@example.com','staff','inquiry','주차 문의','주차 가능 여부 확인'||chr(10)||'회신 필요','2030-01-15',k1) is distinct from jsonb_build_object('status','ok','result','already_done','id',r1)
   or ai_work.create_work_request_v1(c,staff2,'t@example.com','staff','inquiry','주차 문의','',null,k1) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: create replay'; end if;
  r2:=(ai_work.create_work_request_v1(c,staff2,'t@example.com','staff','booking','예약 변경 요청','',null,gen_random_uuid())->>'id')::uuid;
  r3:=(ai_work.create_work_request_v1(c,owner,'o@example.com','owner','task','재고 확인','',null,gen_random_uuid())->>'id')::uuid;
  if r2 is null or r3 is null or (select count(*) from ai_work.work_requests)<>3 or (select count(*) from ai_work.work_request_events where action='created')<>3 then raise exception 'STOP: create rows'; end if;
  v:=ai_work.read_work_request_v1(c,staff,'staff',r1);
  if v->>'status' is distinct from 'ok' or v#>>'{request,details}' is distinct from '주차 가능 여부 확인'||chr(10)||'회신 필요' or v#>>'{request,dueDate}' is distinct from '2030-01-15' or v#>'{request,mine}' is distinct from 'true'::jsonb
   or v#>'{request,allowedStatuses}' is distinct from '["cancelled"]'::jsonb or v#>>'{request,version}' is distinct from '1' or jsonb_array_length(v#>'{request,events}')<>1 or v#>>'{request,events,0,actorEmail}' is distinct from 's@example.com' then raise exception 'STOP: detail (%)',v; end if;
  if ai_work.read_work_request_v1(c,staff2,'staff',r1)#>'{request,allowedStatuses}' is distinct from '[]'::jsonb or ai_work.read_work_request_v1(c,owner,'admin',r1)#>'{request,allowedStatuses}' is distinct from '["in_progress","done","cancelled"]'::jsonb
   or ai_work.read_work_request_v1(c,owner,'owner',gen_random_uuid()) is distinct from '{"status":"not_found"}'::jsonb or ai_work.read_work_request_v1(c,owner,'public',r1) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: detail rules'; end if;
  -- List: newest first, page of 2 then the rest, status filter and counts.
  v:=ai_work.list_work_requests_v1(c,staff,'staff',null,null,null,2);
  if jsonb_array_length(v->'items')<>2 or v->'hasMore' is distinct from 'true'::jsonb or v#>>'{items,0,id}' is distinct from r3::text or v#>>'{items,1,id}' is distinct from r2::text or v->'counts' is distinct from '{"open":3,"in_progress":0,"done":0,"cancelled":0}'::jsonb then raise exception 'STOP: list page (%)',v; end if;
  v:=ai_work.list_work_requests_v1(c,staff,'staff',null,(select created_at from ai_work.work_requests where id=r2),r2,2);
  if jsonb_array_length(v->'items')<>1 or v->'hasMore' is distinct from 'false'::jsonb or v#>>'{items,0,id}' is distinct from r1::text or v#>'{items,0,mine}' is distinct from 'true'::jsonb or v#>'{items,0}' ? 'details' then raise exception 'STOP: list cursor (%)',v; end if;
  -- Staff: may cancel own open request only; other changes and others' requests are refused without writing.
  if ai_work.change_work_request_status_v1(c,staff,'s@example.com','staff',r1,1,'done','',gen_random_uuid()) is distinct from '{"status":"not_allowed"}'::jsonb
   or ai_work.change_work_request_status_v1(c,staff,'s@example.com','staff',r2,1,'cancelled','',gen_random_uuid()) is distinct from '{"status":"not_allowed"}'::jsonb
   or ai_work.change_work_request_status_v1(c,staff,'s@example.com','staff',r1,2,'cancelled','',gen_random_uuid()) is distinct from '{"status":"stale","currentVersion":"1","currentStatus":"open"}'::jsonb
   or ai_work.change_work_request_status_v1(c,owner,'o@example.com','owner',gen_random_uuid(),1,'done','',gen_random_uuid()) is distinct from '{"status":"not_found"}'::jsonb
   or ai_work.change_work_request_status_v1(c,owner,'o@example.com','owner',r1,1,'open','',gen_random_uuid()) is distinct from '{"status":"not_allowed"}'::jsonb
   or ai_work.change_work_request_status_v1(c,owner,'o@example.com','owner',r1,1,'done',repeat('가',501),gen_random_uuid()) is distinct from '{"status":"invalid"}'::jsonb then raise exception 'STOP: status refusals'; end if;
  if exists(select 1 from ai_work.work_requests where version<>1) or (select count(*) from ai_work.work_request_events)<>3 then raise exception 'STOP: refusal wrote'; end if;
  if ai_work.change_work_request_status_v1(c,staff2,'t@example.com','staff',r2,1,'cancelled','중복 요청',gen_random_uuid()) is distinct from '{"status":"ok","result":"changed","newStatus":"cancelled","version":"2"}'::jsonb then raise exception 'STOP: staff cancel'; end if;
  -- Owner/admin: process, finish, reopen. Replay with the same request ID returns the earlier result.
  if ai_work.change_work_request_status_v1(c,owner,'o@example.com','admin',r1,1,'in_progress','확인 중',k2) is distinct from '{"status":"ok","result":"changed","newStatus":"in_progress","version":"2"}'::jsonb
   or ai_work.change_work_request_status_v1(c,owner,'o@example.com','admin',r1,1,'in_progress','확인 중',k2) is distinct from '{"status":"ok","result":"already_done","newStatus":"in_progress","version":"2"}'::jsonb
   or ai_work.change_work_request_status_v1(c,owner,'o@example.com','admin',r1,2,'done','',k2) is distinct from '{"status":"invalid"}'::jsonb
   or ai_work.change_work_request_status_v1(c,owner,'o@example.com','owner',r1,2,'done','안내 완료',k3) is distinct from '{"status":"ok","result":"changed","newStatus":"done","version":"3"}'::jsonb
   or ai_work.change_work_request_status_v1(c,owner,'o@example.com','owner',r1,3,'open','',gen_random_uuid()) is distinct from '{"status":"ok","result":"changed","newStatus":"open","version":"4"}'::jsonb then raise exception 'STOP: owner processing'; end if;
  v:=ai_work.read_work_request_v1(c,owner,'owner',r1);
  if jsonb_array_length(v#>'{request,events}')<>4 or v#>>'{request,events,1,note}' is distinct from '확인 중' or v#>>'{request,events,1,actorRole}' is distinct from 'admin' or v#>>'{request,events,2,fromStatus}' is distinct from 'in_progress' or v#>>'{request,events,3,toStatus}' is distinct from 'open'
   or v#>>'{request,status}' is distinct from 'open' or v#>>'{request,version}' is distinct from '4' then raise exception 'STOP: processing record (%)',v; end if;
  if ai_work.list_work_requests_v1(c,owner,'owner','cancelled',null,null,20)#>>'{items,0,id}' is distinct from r2::text or ai_work.list_work_requests_v1(c,owner,'owner',null,null,null,20)->'counts' is distinct from '{"open":2,"in_progress":0,"done":0,"cancelled":1}'::jsonb then raise exception 'STOP: list filter'; end if;
  -- Processing record is append-only for the executor: no update or delete of events, no delete of requests.
  if has_table_privilege(e,'ai_work.work_request_events','UPDATE,DELETE,TRUNCATE') or has_table_privilege(e,'ai_work.work_requests','DELETE,TRUNCATE') then raise exception 'STOP: append only'; end if;
  raise exception 'intentional work request rollback' using errcode='P0901';
 exception when sqlstate 'P0901' then null;
 end;
 select jsonb_build_array((select count(*) from ai_work.work_requests),(select count(*) from ai_work.work_request_events),(select count(*) from ai_knowledge.audit_events),(select count(*) from ai_billing.requests)) into after_rows;
 if before_rows is distinct from after_rows or after_rows is distinct from jsonb_build_array(0,0,(after_rows->>2)::bigint,(after_rows->>3)::bigint) or ai_billing.inspect_installation_v1() is distinct from '{"identity":true,"tables":true,"isolated":true}'::jsonb then raise exception 'STOP: work fixture or isolation changed'; end if;
end; $$;
commit;
select '__CLIENT_ID__' as client_id,'STEP 09-1 SQL PASS' as result,2 as work_tables,4 as work_rpcs,5 as work_policies,0 as persistent_fixture_rows;
