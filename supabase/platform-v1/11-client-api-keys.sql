-- STEP 07-1 | CENTRAL hollobiz-web ONLY | apply once. Do not run in any tenant-only project (cheongmac-ai).
-- Per-client external API keys: SHA-256 of the secret only, never the secret. Scope is fixed to public knowledge read.
-- Issue/revoke/list by the active Google platform root only, audited. No tenant data, memberships, clients,
-- Auth, billing or budgets are changed. Key verification is a read-only boolean-style gate for the server writer.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz' and schema_version=1)
 or to_regprocedure('public.check_current_signup_session()') is null
 or to_regprocedure('public.hollobiz_client_admin_registrations_v1(text,text,text,text,text,text,text)') is null
 or to_regprocedure('platform.authorize_client_knowledge_config_v1(text,text,text,text)') is null
 or not exists(select 1 from pg_roles where rolname='hollobiz_install_sync_writer' and rolcanlogin)
 or (select count(*) from platform.platform_admins where status='active')<>1
 or (select count(*) from pg_class where oid in ('platform.clients'::regclass,'platform.platform_admins'::regclass,'platform.audit_events'::regclass) and relrowsecurity)<>3
 or to_regclass('platform.client_api_keys') is not null
 or to_regprocedure('platform.manage_client_api_key_v1(text,text,text,text,text,text,uuid)') is not null
 or to_regprocedure('platform.resolve_client_api_key_v1(text,text)') is not null
 or to_regprocedure('public.hollobiz_client_api_keys_v1(text,text,text,text,text,text)') is not null
 or exists(select 1 from pg_roles where rolname='hollobiz_api_key_executor') then raise exception 'STOP: wrong project, missing prerequisite, or already installed'; end if;
end; $$;
create role hollobiz_api_key_executor nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
do $$ begin execute format('grant hollobiz_api_key_executor to %I',current_user); end; $$;
create table platform.client_api_keys (
 id uuid primary key,
 client_id text not null references platform.clients(id),
 label text not null check (char_length(label) between 1 and 60 and label=btrim(label) and label !~ '[[:cntrl:]]'),
 secret_sha256 text not null unique check (secret_sha256 collate "C" ~ '^[0-9a-f]{64}$'),
 scope text not null default 'knowledge.read.public' check (scope='knowledge.read.public'),
 status text not null default 'active' check (status in ('active','revoked')),
 created_by uuid not null references auth.users(id), created_at timestamptz not null default clock_timestamp(),
 revoked_by uuid references auth.users(id), revoked_at timestamptz,
 version bigint not null default 1 check (version>0),
 check ((status='active' and revoked_by is null and revoked_at is null) or (status='revoked' and revoked_by is not null and revoked_at is not null))
);
create index platform_api_keys_client_idx on platform.client_api_keys(client_id,status,created_at);
alter table platform.client_api_keys enable row level security;
revoke all on platform.client_api_keys from public,anon,authenticated,service_role;
grant usage,create on schema platform to hollobiz_api_key_executor;
grant select(id,status) on platform.clients to hollobiz_api_key_executor;
grant select(user_id,status) on platform.platform_admins to hollobiz_api_key_executor;
grant select(id,client_id,label,secret_sha256,scope,status,created_at,revoked_at,version) on platform.client_api_keys to hollobiz_api_key_executor;
grant insert(id,client_id,label,secret_sha256,created_by) on platform.client_api_keys to hollobiz_api_key_executor;
grant update(status,revoked_by,revoked_at,version) on platform.client_api_keys to hollobiz_api_key_executor;
grant insert(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) on platform.audit_events to hollobiz_api_key_executor;
create policy api_key_client_read on platform.clients for select to hollobiz_api_key_executor using(true);
create policy api_key_root_read on platform.platform_admins for select to hollobiz_api_key_executor using(status='active');
create policy api_key_read on platform.client_api_keys for select to hollobiz_api_key_executor using(true);
create policy api_key_insert on platform.client_api_keys for insert to hollobiz_api_key_executor with check(status='active' and version=1 and scope='knowledge.read.public' and exists(select 1 from platform.platform_admins a where a.user_id=created_by and a.status='active') and exists(select 1 from platform.clients c where c.id=client_id and c.status in ('draft','provisioning','active')));
create policy api_key_revoke on platform.client_api_keys for update to hollobiz_api_key_executor using(status='active') with check(status='revoked' and exists(select 1 from platform.platform_admins a where a.user_id=revoked_by and a.status='active'));
create policy api_key_audit_insert on platform.audit_events for insert to hollobiz_api_key_executor with check(action in ('client.api_key_issued','client.api_key_revoked') and target_type='client_api_key' and result='success' and exists(select 1 from platform.platform_admins a where a.user_id=actor_user_id and a.status='active') and exists(select 1 from platform.client_api_keys k where k.id::text=target_id and k.client_id=target_client_id));

-- Actor comes from the authenticated wrapper only. The secret itself never reaches the database.
create function platform.manage_client_api_key_v1(p_action text,p_client_id text,p_label text,p_id text,p_secret_sha256 text,p_version text,p_actor uuid) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_id uuid; v_client text; v_status text; v_version bigint; v_rows jsonb;
begin
 if p_actor is null or not exists(select 1 from platform.platform_admins where user_id=p_actor and status='active') then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 if p_action='list' then
  if p_client_id is null or p_client_id collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or p_label is not null or p_id is not null or p_secret_sha256 is not null or p_version is not null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  v_client:=p_client_id;
  if not exists(select 1 from platform.clients where id=v_client) then return jsonb_build_object('ok',false,'code','CLIENT_NOT_FOUND'); end if;
 elsif p_action='issue' then
  if p_client_id is null or p_client_id collate "C" !~ '^[a-z][a-z0-9_]{0,45}$' or p_label is null or char_length(p_label) not between 1 and 60 or p_label<>btrim(p_label) or p_label ~ '[[:cntrl:]]'
   or p_id is null or p_id collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' or p_secret_sha256 is null or p_secret_sha256 collate "C" !~ '^[0-9a-f]{64}$' or p_version is not null then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  v_client:=p_client_id;
  perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||v_client,0));
  if not exists(select 1 from platform.clients where id=v_client and status in ('draft','provisioning','active')) then return jsonb_build_object('ok',false,'code','CLIENT_NOT_READY'); end if;
  if (select count(*) from platform.client_api_keys where client_id=v_client and status='active')>=5 then return jsonb_build_object('ok',false,'code','KEY_LIMIT'); end if;
  insert into platform.client_api_keys(id,client_id,label,secret_sha256,created_by) values(p_id::uuid,v_client,p_label,p_secret_sha256,p_actor) on conflict do nothing;
  if not found then return jsonb_build_object('ok',false,'code','KEY_CONFLICT'); end if;
  insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) values(p_actor,v_client,'client.api_key_issued','client_api_key',p_id,'success',gen_random_uuid(),jsonb_build_object('scope','knowledge.read.public','version','1'));
 elsif p_action='revoke' then
  if p_client_id is not null or p_label is not null or p_secret_sha256 is not null or p_id is null or p_id collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or p_version is null or p_version collate "C" !~ '^[1-9][0-9]{0,18}$' then return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
  v_id:=p_id::uuid;
  select client_id into v_client from platform.client_api_keys where id=v_id;
  if not found then return jsonb_build_object('ok',false,'code','STALE_KEY'); end if;
  perform pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:'||v_client,0));
  select status,version into v_status,v_version from platform.client_api_keys where id=v_id and client_id=v_client for update;
  if not found or v_status<>'active' or v_version::text is distinct from p_version then return jsonb_build_object('ok',false,'code','STALE_KEY'); end if;
  update platform.client_api_keys set status='revoked',revoked_by=p_actor,revoked_at=clock_timestamp(),version=version+1 where id=v_id and version=v_version and status='active';
  if not found then return jsonb_build_object('ok',false,'code','STALE_KEY'); end if;
  insert into platform.audit_events(actor_user_id,target_client_id,action,target_type,target_id,result,correlation_id,metadata) values(p_actor,v_client,'client.api_key_revoked','client_api_key',v_id::text,'success',gen_random_uuid(),jsonb_build_object('scope','knowledge.read.public','version',(v_version+1)::text));
 else return jsonb_build_object('ok',false,'code','INVALID_REQUEST'); end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',k.id,'label',k.label,'scope',k.scope,'status',k.status,'createdAt',k.created_at,'revokedAt',k.revoked_at,'version',k.version::text) order by k.created_at desc,k.id),'[]'::jsonb) into v_rows from platform.client_api_keys k where k.client_id=v_client;
 return jsonb_build_object('ok',true,'clientId',v_client,'keys',v_rows);
end; $$;
revoke all on function platform.manage_client_api_key_v1(text,text,text,text,text,text,uuid) from public,anon,authenticated,service_role;
alter function platform.manage_client_api_key_v1(text,text,text,text,text,text,uuid) owner to hollobiz_api_key_executor;

-- Server-side external gate: returns the client id only for an active key of an active client, else null.
-- The caller must still pass the existing knowledge configuration gate under the same runtime lock.
create function platform.resolve_client_api_key_v1(p_id text,p_secret_sha256 text) returns text
language sql stable security definer set search_path=pg_catalog,pg_temp as $$
 select k.client_id from platform.client_api_keys k join platform.clients c on c.id=k.client_id
 where k.id=(case when p_id collate "C" ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p_id::uuid end)
 and p_secret_sha256 collate "C" ~ '^[0-9a-f]{64}$' and k.secret_sha256=p_secret_sha256 and k.status='active' and k.scope='knowledge.read.public' and c.status='active';
$$;
revoke all on function platform.resolve_client_api_key_v1(text,text) from public,anon,authenticated,service_role;
alter function platform.resolve_client_api_key_v1(text,text) owner to hollobiz_api_key_executor;
revoke create on schema platform from hollobiz_api_key_executor;
grant execute on function platform.resolve_client_api_key_v1(text,text) to hollobiz_install_sync_writer;
do $$ begin execute format('grant execute on function platform.manage_client_api_key_v1(text,text,text,text,text,text,uuid) to %I',current_user); execute format('grant execute on function platform.resolve_client_api_key_v1(text,text) to %I',current_user); end; $$;

-- Same authentication boundary as the existing registry RPCs: Google platform root from auth.uid(), never caller input.
create function public.hollobiz_client_api_keys_v1(p_action text,p_client_id text,p_label text,p_id text,p_secret_sha256 text,p_version text) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_actor uuid:=auth.uid(); v_email text; v_result jsonb;
begin
 if v_actor is null or public.check_current_signup_session() is distinct from true then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 select lower(btrim(u.email)) into v_email from platform.platform_admins a join auth.users u on u.id=a.user_id where a.user_id=v_actor and a.status='active' and u.email is not null and u.email_confirmed_at is not null and not coalesce(u.is_anonymous,true) and u.raw_app_meta_data->>'provider'='google';
 if not found then return jsonb_build_object('ok',false,'code','UNAUTHORIZED'); end if;
 v_result:=platform.manage_client_api_key_v1(p_action,p_client_id,p_label,p_id,p_secret_sha256,p_version,v_actor);
 if v_result->>'ok'='true' then return v_result||jsonb_build_object('rootEmail',v_email); end if;
 return v_result;
end; $$;
revoke all on function public.hollobiz_client_api_keys_v1(text,text,text,text,text,text) from public,anon,authenticated,service_role;
grant execute on function public.hollobiz_client_api_keys_v1(text,text,text,text,text,text) to authenticated;

-- Rollback-only probes with a synthetic client. Nothing below persists.
do $$
declare actor uuid; other uuid:=gen_random_uuid(); c text:='verify_'||replace(gen_random_uuid()::text,'-',''); k1 text:=gen_random_uuid()::text; k2 text; h1 text:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'); h text; v jsonb; i int;
 old_clients jsonb; old_admins jsonb; old_audit bigint; r record;
begin
 select user_id into strict actor from platform.platform_admins where status='active';
 select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]'::jsonb) into old_clients from platform.clients x;
 select coalesce(jsonb_agg(to_jsonb(x) order by user_id),'[]'::jsonb) into old_admins from platform.platform_admins x;
 select count(*) into old_audit from platform.audit_events;
 if public.hollobiz_client_api_keys_v1('list','hollobiz',null,null,null,null)->>'code' is distinct from 'UNAUTHORIZED' then raise exception 'STOP: unauthenticated RPC allowed'; end if;
 if platform.manage_client_api_key_v1('list','hollobiz',null,null,null,null,other)->>'code' is distinct from 'UNAUTHORIZED'
 or platform.manage_client_api_key_v1('list',null,null,null,null,null,actor)->>'code' is distinct from 'INVALID_REQUEST'
 or platform.manage_client_api_key_v1('issue','hollobiz',' pad ',k1,h1,null,actor)->>'code' is distinct from 'INVALID_REQUEST'
 or platform.manage_client_api_key_v1('issue','hollobiz','ok',k1,upper(h1),null,actor)->>'code' is distinct from 'INVALID_REQUEST'
 or platform.manage_client_api_key_v1('issue','hollobiz','ok','not-a-uuid',h1,null,actor)->>'code' is distinct from 'INVALID_REQUEST'
 or platform.manage_client_api_key_v1('issue','hollobiz',repeat('x',61),k1,h1,null,actor)->>'code' is distinct from 'INVALID_REQUEST'
 or platform.manage_client_api_key_v1('drop','hollobiz',null,null,null,null,actor)->>'code' is distinct from 'INVALID_REQUEST'
 or platform.manage_client_api_key_v1('list',c,null,null,null,null,actor)->>'code' is distinct from 'CLIENT_NOT_FOUND'
 or platform.resolve_client_api_key_v1('x',h1) is not null or platform.resolve_client_api_key_v1(k1,'x') is not null then raise exception 'STOP: input or actor guard'; end if;
 begin
  insert into platform.clients(id,display_name,status) values(c,'Rollback API key probe','draft');
  v:=platform.manage_client_api_key_v1('issue',c,'probe key',k1,h1,null,actor);
  if v->>'ok' is distinct from 'true' or jsonb_array_length(v->'keys')<>1 or (v->'keys'->0) ? 'secretSha256' or v::text like '%'||h1||'%' then raise exception 'STOP: issue probe'; end if;
  if platform.manage_client_api_key_v1('issue',c,'dup',k1,encode(sha256(convert_to(k1,'UTF8')),'hex'),null,actor)->>'code' is distinct from 'KEY_CONFLICT'
  or platform.manage_client_api_key_v1('issue',c,'dup',gen_random_uuid()::text,h1,null,actor)->>'code' is distinct from 'KEY_CONFLICT' then raise exception 'STOP: duplicate accepted'; end if;
  if platform.resolve_client_api_key_v1(k1,h1) is not null then raise exception 'STOP: draft client admitted'; end if;
  update platform.clients set status='active' where id=c;
  if platform.resolve_client_api_key_v1(k1,h1) is distinct from c or platform.resolve_client_api_key_v1(k1,encode(sha256(convert_to('wrong','UTF8')),'hex')) is not null or platform.resolve_client_api_key_v1(gen_random_uuid()::text,h1) is not null then raise exception 'STOP: resolve gate'; end if;
  for i in 1..4 loop
   v:=platform.manage_client_api_key_v1('issue',c,'probe '||i,gen_random_uuid()::text,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),null,actor);
   if v->>'ok' is distinct from 'true' then raise exception 'STOP: issue % failed',i; end if;
  end loop;
  if platform.manage_client_api_key_v1('issue',c,'sixth',gen_random_uuid()::text,encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'),null,actor)->>'code' is distinct from 'KEY_LIMIT' then raise exception 'STOP: key limit'; end if;
  if platform.manage_client_api_key_v1('revoke',null,null,k1,null,'2',actor)->>'code' is distinct from 'STALE_KEY' or platform.manage_client_api_key_v1('revoke',c,null,k1,null,'1',actor)->>'code' is distinct from 'INVALID_REQUEST' then raise exception 'STOP: stale revoke allowed'; end if;
  v:=platform.manage_client_api_key_v1('revoke',null,null,k1,null,'1',actor);
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: revoke probe'; end if;
  if not exists(select 1 from platform.client_api_keys where id=k1::uuid and status='revoked' and revoked_by=actor and version=2) or platform.resolve_client_api_key_v1(k1,h1) is not null then raise exception 'STOP: revoked key still admitted'; end if;
  if platform.manage_client_api_key_v1('revoke',null,null,k1,null,'2',actor)->>'code' is distinct from 'STALE_KEY' then raise exception 'STOP: double revoke'; end if;
  k2:=gen_random_uuid()::text; h:=encode(sha256(convert_to(k2,'UTF8')),'hex');
  -- A stable read in the same statement as a volatile write uses the earlier snapshot: keep them separate.
  v:=platform.manage_client_api_key_v1('issue',c,'after revoke',k2,h,null,actor);
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: reissue (%)',coalesce(v->>'code','UNKNOWN'); end if;
  if platform.resolve_client_api_key_v1(k2,h) is distinct from c then raise exception 'STOP: reissued key not admitted'; end if;
  update platform.clients set status='suspended' where id=c;
  if platform.resolve_client_api_key_v1(k2,h) is not null or platform.manage_client_api_key_v1('issue',c,'suspended',gen_random_uuid()::text,h1,null,actor)->>'code' is distinct from 'CLIENT_NOT_READY' then raise exception 'STOP: suspended client admitted'; end if;
  if platform.manage_client_api_key_v1('list',c,null,null,null,null,actor)->>'ok' is distinct from 'true' or jsonb_array_length(platform.manage_client_api_key_v1('list',c,null,null,null,null,actor)->'keys')<>6 then raise exception 'STOP: list probe'; end if;
  if (select count(*) from platform.audit_events where target_client_id=c and target_type='client_api_key' and actor_user_id=actor and result='success')<>7
  or exists(select 1 from platform.audit_events where target_client_id=c and (metadata::text like '%'||h1||'%' or metadata::text like '%'||h||'%')) then raise exception 'STOP: audit mismatch'; end if;
  raise exception 'intentional rollback' using errcode='P0701';
 exception when sqlstate 'P0701' then null;
 end;
 if exists(select 1 from platform.client_api_keys) or old_clients is distinct from (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]'::jsonb) from platform.clients x) or old_admins is distinct from (select coalesce(jsonb_agg(to_jsonb(x) order by user_id),'[]'::jsonb) from platform.platform_admins x) or old_audit<>(select count(*) from platform.audit_events) then raise exception 'STOP: persistent verification data changed'; end if;
 for r in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','supabase_auth_admin','hollobiz_billing_writer','hollobiz_billing_executor','hollobiz_budget_manager','hollobiz_budget_executor','hollobiz_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor','hollobiz_admin_registration_executor','hollobiz_knowledge_read','hollobiz_conv_write') loop
  if has_table_privilege(r.oid,'platform.client_api_keys','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,'platform.client_api_keys','SELECT,INSERT,UPDATE,REFERENCES')
  or has_function_privilege(r.oid,'platform.manage_client_api_key_v1(text,text,text,text,text,text,uuid)','EXECUTE')
  or has_function_privilege(r.oid,'public.hollobiz_client_api_keys_v1(text,text,text,text,text,text)','EXECUTE') is distinct from (r.rolname='authenticated')
  or has_function_privilege(r.oid,'platform.resolve_client_api_key_v1(text,text)','EXECUTE') is distinct from (r.rolname='hollobiz_install_sync_writer') then raise exception 'STOP: unintended API key grant (%)',r.rolname; end if;
 end loop;
 if has_schema_privilege('hollobiz_api_key_executor','platform','CREATE') or has_schema_privilege('hollobiz_api_key_executor','ai_billing','USAGE,CREATE') or has_schema_privilege('hollobiz_api_key_executor','ai_knowledge','USAGE,CREATE')
 or has_table_privilege('hollobiz_api_key_executor','platform.client_memberships','SELECT,INSERT,UPDATE,DELETE') or has_any_column_privilege('hollobiz_api_key_executor','platform.client_memberships','SELECT,INSERT,UPDATE,REFERENCES')
 or has_any_column_privilege('hollobiz_api_key_executor','platform.platform_admins','INSERT,UPDATE,REFERENCES') or has_table_privilege('hollobiz_api_key_executor','platform.platform_admins','INSERT,UPDATE,DELETE,TRUNCATE')
 or has_any_column_privilege('hollobiz_api_key_executor','platform.clients','INSERT,UPDATE,REFERENCES') or has_table_privilege('hollobiz_api_key_executor','platform.clients','INSERT,UPDATE,DELETE,TRUNCATE')
 or has_table_privilege('hollobiz_api_key_executor','platform.client_api_keys','DELETE,TRUNCATE') or has_any_column_privilege('hollobiz_api_key_executor','platform.client_api_keys','REFERENCES')
 or has_any_column_privilege('hollobiz_api_key_executor','platform.client_connections','SELECT,INSERT,UPDATE') then raise exception 'STOP: executor exceeds scope'; end if;
end; $$;
commit;
notify pgrst,'reload schema';
select 'STEP 07-1 SQL PASS' as result,(select count(*) from platform.client_api_keys) as api_keys,(select count(*) from pg_policies where schemaname='platform' and policyname like 'api\_key\_%') as policies,(select count(*) from platform.clients) as clients;
