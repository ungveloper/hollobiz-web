-- STEP 03E-3B-1: database reservation foundation. Run ONCE as SQL Editor admin.
-- Stop app requests first. Replace REPLACE_CLIENT_ID in this file for the matching project.
-- Existing ledger rows remain untouched; this migration alone does not enforce app requests.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '20s';
do $$
declare
    v_client text := 'REPLACE_CLIENT_ID';
    v_role text := v_client || '_billing_writer';
begin
    if v_client !~ '^[a-z][a-z0-9_-]{0,47}$'
       or to_regclass('ai_billing.requests') is null
       or to_regclass('ai_billing.monthly_budgets') is null
       or (select count(*) from pg_roles where rolname ~ '^[a-z][a-z0-9_-]{0,47}_billing_writer$') <> 1
       or not exists (select 1 from pg_roles where rolname=v_role and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
       or exists (select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=v_role)
       or (select count(*) from pg_class where oid in (to_regclass('ai_billing.requests'),to_regclass('ai_billing.monthly_budgets')) and relrowsecurity) <> 2
       or (select count(*) from pg_policies where schemaname='ai_billing' and tablename='requests' and v_role=any(roles)) <> 3
       or not exists (select 1 from pg_policies where schemaname='ai_billing' and tablename='monthly_budgets' and policyname='monthly_budget_select' and v_role=any(roles))
    then raise exception 'Wrong project or missing prior billing migration'; end if;
    if exists (select 1 from pg_attribute where attrelid='ai_billing.requests'::regclass and attname='reserved_nano_usd' and not attisdropped)
       or to_regprocedure('ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)') is not null
    then raise exception 'Reservation objects already exist; do not rerun'; end if;
    alter table ai_billing.requests add column reserved_nano_usd bigint
        constraint requests_reservation_positive_check check (reserved_nano_usd > 0);
    -- NULL is intentional for historic requests. No UPDATE permission for this column.
    execute format('grant insert (reserved_nano_usd) on ai_billing.requests to %I',v_role);
end;
$$;

-- Call this as the restricted writer in READ COMMITTED; commit before provider call.
-- Same lock key must be used by budget updates and eventual ledger finalization.
-- No SECURITY DEFINER and no dynamic SQL in the runtime function.
create function ai_billing.reserve_request(
    p_request_id uuid, p_client text, p_actor_user_id uuid, p_mode text,
    p_requested_model text, p_reserve_nano_usd bigint
) returns text
language plpgsql volatile security invoker
set search_path = pg_catalog
as $$
declare
    v_month date;
    v_from timestamptz;
    v_until timestamptz;
    v_limit bigint;
    v_known numeric;
    v_held numeric;
    v_legacy bigint;
begin
    if p_client is distinct from 'REPLACE_CLIENT_ID' or p_request_id is null or p_actor_user_id is null
       or p_mode is null or p_mode not in ('json','stream')
       or p_requested_model is null or length(btrim(p_requested_model))=0 or length(p_requested_model)>256
       or p_reserve_nano_usd is null or p_reserve_nano_usd<=0
    then return 'INVALID_INPUT'; end if;
    if current_setting('transaction_isolation') <> 'read committed' then
        raise exception 'Reservation requires READ COMMITTED';
    end if;
    perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:' || p_client,0));
    -- Same timestamp as the requests.started_at default; month attributed at transaction start.
    v_month := date_trunc('month',transaction_timestamp() at time zone 'Asia/Seoul')::date;
    v_from := v_month::timestamp at time zone 'Asia/Seoul';
    v_until := (v_month + interval '1 month') at time zone 'Asia/Seoul';
    select b.limit_nano_usd into v_limit from ai_billing.monthly_budgets b
        where b.client_id=p_client and b.month_start=v_month;
    if v_limit is null then return 'BUDGET_UNCONFIGURED'; end if;
    if v_limit=0 then return 'BUDGET_EXCEEDED'; end if;
    select coalesce(sum(r.estimated_nano_usd) filter (where r.cost_status='estimated'),0),
           coalesce(sum(r.reserved_nano_usd) filter (where r.cost_status<>'estimated'),0),
           count(*) filter (where r.cost_status<>'estimated' and r.reserved_nano_usd is null)
    into v_known,v_held,v_legacy
    from ai_billing.requests r
    where r.client_id=p_client and r.started_at>=v_from and r.started_at<v_until;
    if v_legacy>0 then return 'BUDGET_UNRESOLVED'; end if;
    if v_known+v_held+p_reserve_nano_usd::numeric>v_limit::numeric then return 'BUDGET_EXCEEDED'; end if;
    insert into ai_billing.requests (request_id,client_id,actor_user_id,request_mode,requested_model,reserved_nano_usd)
    values (p_request_id,p_client,p_actor_user_id,p_mode,p_requested_model,p_reserve_nano_usd);
    return 'RESERVED';
end;
$$;
revoke all on function ai_billing.reserve_request(uuid,text,uuid,text,text,bigint) from public, anon, authenticated, service_role;
do $$
declare
    v_role text := 'REPLACE_CLIENT_ID' || '_billing_writer';
    v_proc regprocedure := 'ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)'::regprocedure;
begin
    execute format('revoke all on function ai_billing.reserve_request(uuid,text,uuid,text,text,bigint) from %I',v_role);
    execute format('grant execute on function ai_billing.reserve_request(uuid,text,uuid,text,text,bigint) to %I',v_role);
    if not has_function_privilege(v_role,v_proc,'EXECUTE')
       or not has_column_privilege(v_role,'ai_billing.requests','reserved_nano_usd','INSERT')
       or has_column_privilege(v_role,'ai_billing.requests','reserved_nano_usd','UPDATE')
       or exists (select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and
          (has_function_privilege(a.oid,v_proc,'EXECUTE') or has_column_privilege(a.oid,'ai_billing.requests','reserved_nano_usd','INSERT, UPDATE')))
       or exists (select 1 from pg_proc where oid=v_proc and prosecdef)
    then raise exception 'Unexpected reservation privileges'; end if;
end;
$$;
commit;
select 'reservation_schema_ready' as verification,
       count(*) filter (where reserved_nano_usd is not null) as reserved_rows,
       count(*) filter (where cost_status<>'estimated' and reserved_nano_usd is null) as unresolved_legacy_rows
from ai_billing.requests;
