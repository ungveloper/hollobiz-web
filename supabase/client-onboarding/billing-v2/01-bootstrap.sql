-- Fragment: NEW project only. Install final permissions from the start, no prior migrations.
create schema ai_billing;
revoke all on schema ai_billing from public, anon, authenticated, service_role;
create table ai_billing.requests (
 request_id uuid primary key, client_id text not null check(client_id='__CLIENT_ID__'), actor_user_id uuid not null,
 request_mode text not null check(request_mode in ('json','stream')), requested_model text not null,
 provider_model text, provider_response_id text, service_tier text,
 status text not null default 'started' check(status in ('started','completed','failed','cancelled','unknown')),
 cost_status text not null default 'pending' check(cost_status in ('pending','estimated','unavailable')),
 input_tokens bigint check(input_tokens>=0), output_tokens bigint check(output_tokens>=0), total_tokens bigint check(total_tokens>=0),
 estimated_nano_usd bigint check(estimated_nano_usd>=0), pricing_version text, cost_snapshot jsonb check(cost_snapshot is null or jsonb_typeof(cost_snapshot)='object'), cost_reason text,
 started_at timestamptz not null default now(), finished_at timestamptz, reserved_nano_usd bigint not null check(reserved_nano_usd>0),
 constraint requests_token_total_check check ((input_tokens is null and output_tokens is null and total_tokens is null) or (input_tokens is not null and output_tokens is not null and total_tokens is not null and input_tokens::numeric+output_tokens::numeric=total_tokens)),
 constraint requests_lifecycle_check check ((status='started' and finished_at is null and cost_status='pending') or (status<>'started' and finished_at is not null and finished_at>=started_at and cost_status<>'pending')),
 constraint requests_cost_check check ((cost_status='estimated' and estimated_nano_usd is not null and pricing_version is not null and cost_snapshot is not null and provider_model is not null and service_tier is not null and total_tokens is not null and cost_reason is null) or (cost_status='pending' and estimated_nano_usd is null and cost_reason is null) or (cost_status='unavailable' and estimated_nano_usd is null and cost_reason is not null))
);
create index ai_billing_requests_client_started_idx on ai_billing.requests(client_id,started_at desc);
create index ai_billing_requests_client_status_idx on ai_billing.requests(client_id,status,started_at);
create unique index ai_billing_requests_provider_response_idx on ai_billing.requests(client_id,provider_response_id) where provider_response_id is not null;
create table ai_billing.monthly_budgets (
 client_id text not null check(client_id='__CLIENT_ID__'), month_start date not null check(isfinite(month_start) and extract(day from month_start)=1),
 limit_nano_usd bigint not null check(limit_nano_usd>=0), created_at timestamptz not null default now(), updated_at timestamptz not null default now(), primary key(client_id,month_start)
);
alter table ai_billing.requests enable row level security;
alter table ai_billing.monthly_budgets enable row level security;
revoke all on all tables in schema ai_billing from public, anon, authenticated, service_role;
do $$
declare c constant text:='__CLIENT_ID__'; w text:=c||'_billing_writer'; e text:=c||'_billing_executor';
begin
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',w);
 execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls',e);
 execute format('grant %I to %I',e,current_user);
 execute format('grant usage on schema ai_billing to %I',w);
 execute format('grant usage, create on schema ai_billing to %I',e);
 execute format('grant select on ai_billing.requests, ai_billing.monthly_budgets to %I,%I',w,e);
 execute format('grant insert (request_id,client_id,actor_user_id,request_mode,requested_model,reserved_nano_usd) on ai_billing.requests to %I',e);
 execute format('grant update (provider_model,provider_response_id,service_tier,status,cost_status,input_tokens,output_tokens,total_tokens,estimated_nano_usd,pricing_version,cost_snapshot,cost_reason,finished_at) on ai_billing.requests to %I',e);
 execute format('create policy billing_select on ai_billing.requests for select to %I,%I using (client_id=%L)',w,e,c);
 execute format('create policy billing_insert on ai_billing.requests for insert to %I with check(client_id=%L and status=''started'' and cost_status=''pending'')',e,c);
 execute format('create policy billing_update on ai_billing.requests for update to %I using(client_id=%L and status=''started'') with check(client_id=%L and status<>''started'')',e,c,c);
 execute format('create policy monthly_budget_select on ai_billing.monthly_budgets for select to %I,%I using(client_id=%L)',w,e,c);
end; $$;
-- Fixed tenant, qualified relations, no dynamic SQL, no public EXECUTE.
-- Reservation minimums match openai-pricing.ts (2026-12-15 conservative bounds).
create function ai_billing.reserve_request(
 p_request_id uuid,p_client text,p_actor_user_id uuid,p_mode text,p_requested_model text,p_reserve_nano_usd bigint
) returns text language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare
 v_month date; v_from timestamptz; v_until timestamptz; v_limit bigint;
 v_known numeric; v_held numeric; v_legacy bigint; v_min bigint;
begin
 v_min := case p_requested_model when 'gpt-6.2-astra' then 36961920000
 when 'gpt-6.2-sol' then 9240480000 when 'gpt-6.1-terra' then 5260240000
 when 'gpt-6-luna' then 526024000 else null end;
 if p_client is distinct from '__CLIENT_ID__' or p_request_id is null or p_actor_user_id is null
 or p_mode is null or p_mode not in ('json','stream') or v_min is null
 or p_reserve_nano_usd is null or p_reserve_nano_usd<v_min then return 'INVALID_INPUT'; end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Reservation requires READ COMMITTED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:'||p_client,0));
 v_month:=date_trunc('month',transaction_timestamp() at time zone 'Asia/Seoul')::date;
 v_from:=v_month::timestamp at time zone 'Asia/Seoul';
 v_until:=(v_month+interval '1 month') at time zone 'Asia/Seoul';
 select b.limit_nano_usd into v_limit from ai_billing.monthly_budgets b where b.client_id=p_client and b.month_start=v_month;
 if v_limit is null then return 'BUDGET_UNCONFIGURED'; end if;
 if v_limit=0 then return 'BUDGET_EXCEEDED'; end if;
 select coalesce(sum(r.estimated_nano_usd) filter(where r.cost_status='estimated'),0),
 coalesce(sum(r.reserved_nano_usd) filter(where r.cost_status<>'estimated'),0),
 count(*) filter(where r.cost_status<>'estimated' and r.reserved_nano_usd is null)
 into v_known,v_held,v_legacy from ai_billing.requests r
 where r.client_id=p_client and r.started_at>=v_from and r.started_at<v_until;
 if v_legacy>0 then return 'BUDGET_UNRESOLVED'; end if;
 if v_known+v_held+p_reserve_nano_usd::numeric>v_limit::numeric then return 'BUDGET_EXCEEDED'; end if;
 insert into ai_billing.requests(request_id,client_id,actor_user_id,request_mode,requested_model,reserved_nano_usd)
 values(p_request_id,p_client,p_actor_user_id,p_mode,p_requested_model,p_reserve_nano_usd);
 return 'RESERVED';
end; $$;

-- No caller-controlled table/role/SQL. Never settle legacy unreserved rows or finished rows.
-- The server remains the trusted source of provider usage; this function cannot authenticate a provider invoice.
create function ai_billing.finalize_request(
 p_request_id uuid,p_client text,p_status text,p_cost_status text,p_provider_id text,p_model text,p_tier text,
 p_input bigint,p_output bigint,p_total bigint,p_estimated bigint,p_pricing text,p_snapshot jsonb,p_reason text
) returns uuid language plpgsql volatile security definer set search_path=pg_catalog,pg_temp as $$
declare v_id uuid;
begin
 if p_client is distinct from '__CLIENT_ID__' or p_request_id is null
 or p_status is null or p_status not in ('completed','failed','cancelled','unknown')
 or p_cost_status is null or p_cost_status not in ('estimated','unavailable')
 or (p_provider_id is not null and p_provider_id !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$')
 or (p_model is not null and p_model !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$')
 or (p_tier is not null and p_tier !~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$')
 or not ((p_input is null and p_output is null and p_total is null) or
 (p_input is not null and p_output is not null and p_total is not null and p_input>=0 and p_output>=0 and p_input::numeric+p_output::numeric=p_total))
 then raise exception 'Invalid settlement input' using errcode='22023'; end if;
 if p_cost_status='estimated' then
  if p_estimated is null or p_estimated<0 or p_pricing is null or p_snapshot is null or jsonb_typeof(p_snapshot)<>'object'
  or p_snapshot->>'estimatedNanoUsd' is distinct from p_estimated::text
  or p_snapshot->>'pricingVersion' is distinct from p_pricing
  or p_model is null or p_tier is null or p_total is null or p_reason is not null
  then raise exception 'Invalid estimated settlement' using errcode='22023'; end if;
 else
  if p_estimated is not null or p_pricing is not null or p_snapshot is not null or p_reason is null or length(p_reason)>256 or length(btrim(p_reason))=0
  then raise exception 'Invalid unresolved settlement' using errcode='22023'; end if;
 end if;
 if current_setting('transaction_isolation')<>'read committed' then raise exception 'Settlement requires READ COMMITTED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:'||p_client,0));
 update ai_billing.requests set provider_response_id=p_provider_id,provider_model=p_model,service_tier=p_tier,
 status=p_status,cost_status=p_cost_status,input_tokens=p_input,output_tokens=p_output,total_tokens=p_total,
 estimated_nano_usd=p_estimated,pricing_version=p_pricing,cost_snapshot=p_snapshot,cost_reason=p_reason,
 finished_at=greatest(clock_timestamp(),started_at)
 where request_id=p_request_id and client_id=p_client and status='started' and reserved_nano_usd is not null
 returning request_id into v_id;
 return v_id;
end; $$;

do $$
declare c constant text:='__CLIENT_ID__'; w text:=c||'_billing_writer'; e text:=c||'_billing_executor';
 f regprocedure; role_name text;
begin
 foreach f in array array['ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)'::regprocedure,'ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)'::regprocedure] loop
   execute format('revoke all on function %s from public, anon, authenticated, service_role, %I',f,w);
   execute format('grant execute on function %s to %I',f,w);
   execute format('alter function %s owner to %I',f,e);
 end loop;
 execute format('revoke create on schema ai_billing from %I',e);
 if exists(select 1 from pg_roles where rolname=w and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=w) or pg_has_role(w,e,'MEMBER') or has_schema_privilege(w,'ai_billing','CREATE') or has_schema_privilege(e,'ai_billing','CREATE')
 or has_table_privilege(w,'ai_billing.requests','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 or has_any_column_privilege(w,'ai_billing.requests','INSERT,UPDATE,REFERENCES')
 or has_table_privilege(w,'ai_billing.monthly_budgets','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 or has_any_column_privilege(w,'ai_billing.monthly_budgets','INSERT,UPDATE,REFERENCES')
 or not has_table_privilege(w,'ai_billing.requests','SELECT') or not has_table_privilege(w,'ai_billing.monthly_budgets','SELECT')
 or exists(select 1 from pg_roles where rolname=e and (rolcanlogin or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
 or exists(select 1 from pg_class a join pg_roles r on r.oid=a.relowner where a.oid in ('ai_billing.requests'::regclass,'ai_billing.monthly_budgets'::regclass) and r.rolname=e)
 or exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=e)
 then raise exception 'STOP: unexpected effective role privileges'; end if;
 foreach f in array array['ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)'::regprocedure,'ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)'::regprocedure] loop
  if not has_function_privilege(w,f,'EXECUTE') or not exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=f and p.prosecdef and r.rolname=e)
  then raise exception 'STOP: function ownership or ACL incorrect'; end if;
  foreach role_name in array array['anon','authenticated','service_role'] loop
   if has_function_privilege(role_name,f,'EXECUTE') then raise exception 'STOP: unexpected API role execution'; end if;
  end loop;
 end loop;
end; $$;

-- Check the changed functions before committing DDL. Temporary budget and synthetic rows
-- are confined to a PL/pgSQL subtransaction, intentionally rolled back even on success.
do $$
declare c constant text:='__CLIENT_ID__'; m date:=date_trunc('month',transaction_timestamp() at time zone 'Asia/Seoul')::date;
 a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
 amt constant bigint:=9240480000; known numeric; legacy bigint; held numeric; result text;
 begin
 select coalesce(sum(estimated_nano_usd) filter(where cost_status='estimated'),0),
 count(*) filter(where cost_status<>'estimated' and reserved_nano_usd is null),
 coalesce(sum(reserved_nano_usd) filter(where cost_status<>'estimated'),0)
 into known,legacy,held from ai_billing.requests where client_id=c and started_at>=m::timestamp at time zone 'Asia/Seoul' and started_at<((m+interval '1 month') at time zone 'Asia/Seoul');
 if held<>0 or known+amt+190000>9223372036854775807 then raise exception 'STOP: unexpected test baseline'; end if;
 if ai_billing.reserve_request(a,c,actor,'json','gpt-6.2-sol',amt) is distinct from 'BUDGET_UNCONFIGURED'
 or ai_billing.reserve_request(a,c,actor,'json','gpt-6.2-sol',1) is distinct from 'INVALID_INPUT'
 or ai_billing.reserve_request(a,c||'_other',actor,'json','gpt-6.2-sol',amt) is distinct from 'INVALID_INPUT'
 then raise exception 'STOP: reserve denial checks'; end if;
 if ai_billing.finalize_request(a,c,'unknown','unavailable',null,null,null,null,null,null,null,null,null,'VERIFICATION_ONLY') is not null then raise exception 'STOP: nonexistent request finalized'; end if;
 begin
  insert into ai_billing.monthly_budgets(client_id,month_start,limit_nano_usd) values(c,m,0);
  if ai_billing.reserve_request(a,c,actor,'json','gpt-6.2-sol',amt) is distinct from 'BUDGET_EXCEEDED' then raise exception 'STOP: zero budget'; end if;
  update ai_billing.monthly_budgets set limit_nano_usd=(known+amt)::bigint where client_id=c and month_start=m;
  result:=ai_billing.reserve_request(a,c,actor,'json','gpt-6.2-sol',amt);
  if legacy>0 then
   if result is distinct from 'BUDGET_UNRESOLVED' then raise exception 'STOP: legacy gate'; end if;
  else
   if result is distinct from 'RESERVED' then raise exception 'STOP: funded reservation'; end if;
   if ai_billing.reserve_request(b,c,actor,'stream','gpt-6.2-sol',amt) is distinct from 'BUDGET_EXCEEDED' then raise exception 'STOP: second reservation'; end if;
   if ai_billing.finalize_request(a,c,'completed','estimated','verification_'||a::text,'gpt-6.2-sol','default',70,5,75,190000,'2026-12-11-standard','{"estimatedNanoUsd":190000,"pricingVersion":"2026-12-11-standard"}'::jsonb,null) is distinct from a then raise exception 'STOP: estimated settlement'; end if;
   if ai_billing.finalize_request(a,c,'unknown','unavailable',null,null,null,null,null,null,null,null,null,'VERIFICATION_ONLY') is not null then raise exception 'STOP: finalized row changed'; end if;
   update ai_billing.monthly_budgets set limit_nano_usd=(known+amt+190000)::bigint where client_id=c and month_start=m;
   if ai_billing.reserve_request(b,c,actor,'stream','gpt-6.2-sol',amt) is distinct from 'RESERVED' then raise exception 'STOP: released surplus'; end if;
   if ai_billing.finalize_request(b,c,'unknown','unavailable',null,null,null,null,null,null,null,null,null,'VERIFICATION_ONLY') is distinct from b then raise exception 'STOP: unresolved settlement'; end if;
   if ai_billing.reserve_request(gen_random_uuid(),c,actor,'json','gpt-6.2-sol',amt) is distinct from 'BUDGET_EXCEEDED' then raise exception 'STOP: unresolved reservation lost'; end if;
  end if;
  raise exception 'intentional test rollback' using errcode='P0312';
 exception when sqlstate 'P0312' then null;
 end;
 if exists(select 1 from ai_billing.requests where request_id in (a,b)) or exists(select 1 from ai_billing.monthly_budgets where client_id=c and month_start=m) then raise exception 'STOP: test data remains'; end if;
end; $$;
