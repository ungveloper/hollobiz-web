-- STEP 07-2 | CENTRAL hollobiz-web ONLY | apply once after 11-client-api-keys.sql. Not for cheongmac-ai.
-- Per-key request admission for the external public knowledge API: the same key/client checks as
-- resolve_client_api_key_v1 plus a per-minute counter (60 requests/minute/key). Counters hold no request data.
-- No keys, clients, memberships, Auth, tenant data, billing or budgets are changed.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
set local search_path=pg_catalog,pg_temp;
do $$ begin
 if (select count(*) from ai_knowledge.tenant_identity)<>1 or not exists(select 1 from ai_knowledge.tenant_identity where client_id='hollobiz' and schema_version=1)
 or to_regclass('platform.client_api_keys') is null
 or to_regprocedure('platform.resolve_client_api_key_v1(text,text)') is null
 or not exists(select 1 from pg_roles where rolname='hollobiz_api_key_executor' and not rolcanlogin)
 or not exists(select 1 from pg_roles where rolname='hollobiz_install_sync_writer' and rolcanlogin)
 or (select count(*) from platform.platform_admins where status='active')<>1
 or to_regclass('platform.client_api_key_usage') is not null
 or to_regprocedure('platform.admit_client_api_key_v1(text,text)') is not null then raise exception 'STOP: wrong project, missing 07-1, or already installed'; end if;
end; $$;
create table platform.client_api_key_usage (
 key_id uuid not null references platform.client_api_keys(id),
 window_start timestamptz not null check (window_start=date_trunc('minute',window_start)),
 request_count integer not null check (request_count between 1 and 1000000),
 primary key (key_id,window_start)
);
alter table platform.client_api_key_usage enable row level security;
revoke all on platform.client_api_key_usage from public,anon,authenticated,service_role;
grant create on schema platform to hollobiz_api_key_executor;
grant select(key_id,window_start,request_count),insert(key_id,window_start,request_count),update(request_count),delete on platform.client_api_key_usage to hollobiz_api_key_executor;
create policy api_key_usage_read on platform.client_api_key_usage for select to hollobiz_api_key_executor using(true);
create policy api_key_usage_insert on platform.client_api_key_usage for insert to hollobiz_api_key_executor with check(request_count=1 and exists(select 1 from platform.client_api_keys k where k.id=key_id and k.status='active'));
create policy api_key_usage_update on platform.client_api_key_usage for update to hollobiz_api_key_executor using(true) with check(exists(select 1 from platform.client_api_keys k where k.id=key_id and k.status='active'));
create policy api_key_usage_delete on platform.client_api_key_usage for delete to hollobiz_api_key_executor using(window_start<date_trunc('minute',clock_timestamp())-interval '1 day');

-- Server-only. Returns {"ok":true,"clientId"} or {"ok":false,"code":"DENIED"|"RATE_LIMITED","retryAfter"}.
create function platform.admit_client_api_key_v1(p_id text,p_secret_sha256 text) returns jsonb
language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_id uuid; v_client text; v_window timestamptz:=date_trunc('minute',clock_timestamp()); v_count integer;
begin
 if p_id is null or p_id collate "C" !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' or p_secret_sha256 is null or p_secret_sha256 collate "C" !~ '^[0-9a-f]{64}$' then return jsonb_build_object('ok',false,'code','DENIED'); end if;
 v_id:=p_id::uuid;
 select k.client_id into v_client from platform.client_api_keys k join platform.clients c on c.id=k.client_id
  where k.id=v_id and k.secret_sha256=p_secret_sha256 and k.status='active' and k.scope='knowledge.read.public' and c.status='active';
 if not found then return jsonb_build_object('ok',false,'code','DENIED'); end if;
 insert into platform.client_api_key_usage as u(key_id,window_start,request_count) values(v_id,v_window,1)
  on conflict(key_id,window_start) do update set request_count=least(u.request_count+1,1000000) returning u.request_count into v_count;
 delete from platform.client_api_key_usage where key_id=v_id and window_start<v_window-interval '1 day';
 if v_count>60 then return jsonb_build_object('ok',false,'code','RATE_LIMITED','retryAfter',greatest(1,ceil(extract(epoch from (v_window+interval '1 minute'-clock_timestamp())))::int)); end if;
 return jsonb_build_object('ok',true,'clientId',v_client);
end; $$;
revoke all on function platform.admit_client_api_key_v1(text,text) from public,anon,authenticated,service_role;
alter function platform.admit_client_api_key_v1(text,text) owner to hollobiz_api_key_executor;
revoke create on schema platform from hollobiz_api_key_executor;
grant execute on function platform.admit_client_api_key_v1(text,text) to hollobiz_install_sync_writer;
do $$ begin execute format('grant execute on function platform.admit_client_api_key_v1(text,text) to %I',current_user); end; $$;

-- Rollback-only probes with a synthetic active client and keys. Nothing below persists.
do $$
declare actor uuid; c text:='verify_'||replace(gen_random_uuid()::text,'-',''); k1 text:=gen_random_uuid()::text; k2 text:=gen_random_uuid()::text;
 h1 text:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'); h2 text:=encode(sha256(convert_to(gen_random_uuid()::text,'UTF8')),'hex'); v jsonb; i int;
 old_clients jsonb; old_keys bigint; old_usage bigint; old_audit bigint; r record;
begin
 select user_id into strict actor from platform.platform_admins where status='active';
 select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]'::jsonb) into old_clients from platform.clients x;
 select count(*) into old_keys from platform.client_api_keys; select count(*) into old_usage from platform.client_api_key_usage; select count(*) into old_audit from platform.audit_events;
 if platform.admit_client_api_key_v1(null,h1)->>'code' is distinct from 'DENIED' or platform.admit_client_api_key_v1('x',h1)->>'code' is distinct from 'DENIED' or platform.admit_client_api_key_v1(k1,'x')->>'code' is distinct from 'DENIED' or platform.admit_client_api_key_v1(k1,h1)->>'code' is distinct from 'DENIED' then raise exception 'STOP: input guard'; end if;
 begin
  insert into platform.clients(id,display_name,status) values(c,'Rollback API admission probe','active');
  if platform.manage_client_api_key_v1('issue',c,'probe 1',k1,h1,null,actor)->>'ok' is distinct from 'true' then raise exception 'STOP: issue 1'; end if;
  if platform.manage_client_api_key_v1('issue',c,'probe 2',k2,h2,null,actor)->>'ok' is distinct from 'true' then raise exception 'STOP: issue 2'; end if;
  if platform.admit_client_api_key_v1(k1,h2)->>'code' is distinct from 'DENIED' or platform.admit_client_api_key_v1(k2,h1)->>'code' is distinct from 'DENIED' then raise exception 'STOP: cross-key hash admitted'; end if;
  -- Keep all probe requests inside one counter minute.
  if extract(second from clock_timestamp())>=50 then perform pg_sleep(61-extract(second from clock_timestamp())); end if;
  for i in 1..60 loop
   v:=platform.admit_client_api_key_v1(k1,h1);
   if v->>'ok' is distinct from 'true' or v->>'clientId' is distinct from c then raise exception 'STOP: admission % (%)',i,v; end if;
  end loop;
  v:=platform.admit_client_api_key_v1(k1,h1);
  if v->>'code' is distinct from 'RATE_LIMITED' or (v->>'retryAfter')::int not between 1 and 60 then raise exception 'STOP: rate limit (%)',v; end if;
  v:=platform.admit_client_api_key_v1(k2,h2);
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: limit leaked to another key'; end if;
  if (select request_count from platform.client_api_key_usage where key_id=k1::uuid)<>61 or (select count(*) from platform.client_api_key_usage where key_id in (k1::uuid,k2::uuid))<>2 then raise exception 'STOP: counter mismatch'; end if;
  v:=platform.manage_client_api_key_v1('revoke',null,null,k2,null,'1',actor);
  if v->>'ok' is distinct from 'true' then raise exception 'STOP: revoke'; end if;
  if platform.admit_client_api_key_v1(k2,h2)->>'code' is distinct from 'DENIED' then raise exception 'STOP: revoked key admitted'; end if;
  update platform.clients set status='suspended' where id=c;
  if platform.admit_client_api_key_v1(k1,h1)->>'code' is distinct from 'DENIED' then raise exception 'STOP: suspended client admitted'; end if;
  update platform.clients set status='active' where id=c;
  insert into platform.client_api_key_usage(key_id,window_start,request_count) values(k1::uuid,date_trunc('minute',clock_timestamp())-interval '2 days',5);
  v:=platform.admit_client_api_key_v1(k1,h1);
  if exists(select 1 from platform.client_api_key_usage where key_id=k1::uuid and window_start<date_trunc('minute',clock_timestamp())-interval '1 day') then raise exception 'STOP: old counters kept'; end if;
  raise exception 'intentional rollback' using errcode='P0702';
 exception when sqlstate 'P0702' then null;
 end;
 if old_clients is distinct from (select coalesce(jsonb_agg(to_jsonb(x) order by id),'[]'::jsonb) from platform.clients x) or old_keys<>(select count(*) from platform.client_api_keys) or old_usage<>(select count(*) from platform.client_api_key_usage) or old_audit<>(select count(*) from platform.audit_events) then raise exception 'STOP: persistent verification data changed'; end if;
 for r in select oid,rolname from pg_roles where rolname in ('anon','authenticated','service_role','supabase_auth_admin','hollobiz_billing_writer','hollobiz_billing_executor','hollobiz_budget_manager','hollobiz_budget_executor','hollobiz_install_inspector','hollobiz_install_sync_writer','hollobiz_install_sync_executor','hollobiz_admin_registration_executor','hollobiz_knowledge_read','hollobiz_conv_write') loop
  if has_table_privilege(r.oid,'platform.client_api_key_usage','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') or has_any_column_privilege(r.oid,'platform.client_api_key_usage','SELECT,INSERT,UPDATE,REFERENCES')
  or has_function_privilege(r.oid,'platform.admit_client_api_key_v1(text,text)','EXECUTE') is distinct from (r.rolname='hollobiz_install_sync_writer') then raise exception 'STOP: unintended admission grant (%)',r.rolname; end if;
 end loop;
 if has_schema_privilege('hollobiz_api_key_executor','platform','CREATE') or has_table_privilege('hollobiz_api_key_executor','platform.client_api_key_usage','TRUNCATE,REFERENCES,TRIGGER') or has_table_privilege('hollobiz_api_key_executor','platform.client_api_keys','DELETE,TRUNCATE') then raise exception 'STOP: executor exceeds scope'; end if;
end; $$;
commit;
select 'STEP 07-2 SQL PASS' as result,(select count(*) from platform.client_api_key_usage) as usage_rows,(select count(*) from pg_policies where schemaname='platform' and policyname like 'api\_key\_usage\_%') as policies,(select count(*) from platform.client_api_keys) as api_keys;
