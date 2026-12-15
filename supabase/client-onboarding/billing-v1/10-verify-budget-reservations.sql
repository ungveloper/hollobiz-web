-- STEP 03E-3B-1: administrator SQL Editor test. Stop app requests first.
-- Only for the matching client with current month budget UNCONFIGURED and no real reservations.
-- All synthetic rows and temporary budgets roll back; no AI calls.
-- Real writer and multi-session concurrency are verified in STEP 03E-3B-2.
begin isolation level read committed;
set local lock_timeout = '5s';
set local statement_timeout = '20s';
do $$
declare
    v_client text := 'REPLACE_CLIENT_ID';
    v_role text := v_client || '_billing_writer';
    v_proc regprocedure := 'ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)'::regprocedure;
    v_month date := date_trunc('month',transaction_timestamp() at time zone 'Asia/Seoul')::date;
    v_from timestamptz := v_month::timestamp at time zone 'Asia/Seoul';
    v_until timestamptz := (v_month+interval '1 month') at time zone 'Asia/Seoul';
    v_model text := '__budget_probe_03e3b1__';
    v_actor uuid := gen_random_uuid();
    v_a uuid := gen_random_uuid();
    v_b uuid := gen_random_uuid();
    v_c uuid := gen_random_uuid();
    v_d uuid := gen_random_uuid();
    v_known numeric;
    v_legacy bigint;
    v_result text;
begin
    if v_client !~ '^[a-z][a-z0-9_-]{0,47}$'
       or (select count(*) from pg_roles where rolname ~ '^[a-z][a-z0-9_-]{0,47}_billing_writer$') <> 1
       or not exists (select 1 from pg_roles where rolname=v_role)
       or not has_function_privilege(v_role,v_proc,'EXECUTE')
       or not has_column_privilege(v_role,'ai_billing.requests','reserved_nano_usd','INSERT')
       or has_column_privilege(v_role,'ai_billing.requests','reserved_nano_usd','UPDATE')
       or exists (select 1 from pg_proc where oid=v_proc and prosecdef)
       or exists (select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and has_function_privilege(a.oid,v_proc,'EXECUTE'))
    then raise exception 'Wrong project or unexpected privileges'; end if;
    perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:' || v_client,0));
    if exists (select 1 from ai_billing.monthly_budgets where client_id=v_client and month_start=v_month)
       or exists (select 1 from ai_billing.requests where requested_model=v_model or reserved_nano_usd is not null)
    then raise exception 'Test requires unconfigured current budget and no reservations; stop'; end if;
    select coalesce(sum(estimated_nano_usd) filter (where cost_status='estimated'),0),
           count(*) filter (where cost_status<>'estimated' and reserved_nano_usd is null)
    into v_known,v_legacy from ai_billing.requests
    where client_id=v_client and started_at>=v_from and started_at<v_until;
    if v_known>9223372036854775707 then raise exception 'Test amount too large'; end if;
    v_result := ai_billing.reserve_request(v_a,v_client,v_actor,'json',v_model,60);
    if v_result is distinct from 'BUDGET_UNCONFIGURED' then raise exception 'Unconfigured check failed: %',v_result; end if;
    v_result := ai_billing.reserve_request(v_a,v_client || '_other',v_actor,'json',v_model,60);
    if v_result is distinct from 'INVALID_INPUT' then raise exception 'Foreign client check failed'; end if;
    v_result := ai_billing.reserve_request(v_a,v_client,v_actor,'json',v_model,0);
    if v_result is distinct from 'INVALID_INPUT' then raise exception 'Invalid reservation check failed'; end if;
    insert into ai_billing.monthly_budgets(client_id,month_start,limit_nano_usd) values(v_client,v_month,0);
    v_result := ai_billing.reserve_request(v_a,v_client,v_actor,'json',v_model,60);
    if v_result is distinct from 'BUDGET_EXCEEDED' then raise exception 'Zero limit check failed'; end if;
    update ai_billing.monthly_budgets set limit_nano_usd=(v_known+100)::bigint where client_id=v_client and month_start=v_month;
    if v_legacy>0 then
        v_result := ai_billing.reserve_request(v_a,v_client,v_actor,'json',v_model,60);
        if v_result is distinct from 'BUDGET_UNRESOLVED' then raise exception 'Legacy unknown cost check failed'; end if;
        if exists (select 1 from ai_billing.requests where requested_model=v_model) then raise exception 'Denied request inserted'; end if;
        raise notice 'PASS: legacy unresolved gate (funded path requires no legacy unresolved rows)';
    else
        v_result := ai_billing.reserve_request(v_a,v_client,v_actor,'json',v_model,60);
        if v_result is distinct from 'RESERVED' then raise exception 'First reservation failed: %',v_result; end if;
        v_result := ai_billing.reserve_request(v_b,v_client,v_actor,'stream',v_model,60);
        if v_result is distinct from 'BUDGET_EXCEEDED' then raise exception 'Second reservation exceeded limit'; end if;
        update ai_billing.requests set status='cancelled',cost_status='unavailable',cost_reason='SYNTHETIC_TEST',finished_at=greatest(clock_timestamp(),started_at) where request_id=v_a;
        v_result := ai_billing.reserve_request(v_b,v_client,v_actor,'stream',v_model,41);
        if v_result is distinct from 'BUDGET_EXCEEDED' then raise exception 'Unavailable reservation released unexpectedly'; end if;
        v_result := ai_billing.reserve_request(v_b,v_client,v_actor,'stream',v_model,40);
        if v_result is distinct from 'RESERVED' then raise exception 'Exact balance rejected'; end if;
        update ai_billing.requests set status='completed',cost_status='estimated',estimated_nano_usd=10,
            provider_model=v_model,service_tier='default',input_tokens=1,output_tokens=1,total_tokens=2,
            pricing_version='SYNTHETIC_TEST',cost_snapshot='{}'::jsonb,finished_at=greatest(clock_timestamp(),started_at) where request_id=v_b;
        v_result := ai_billing.reserve_request(v_c,v_client,v_actor,'json',v_model,30);
        if v_result is distinct from 'RESERVED' then raise exception 'Settled reservation surplus not released'; end if;
        v_result := ai_billing.reserve_request(v_d,v_client,v_actor,'json',v_model,1);
        if v_result is distinct from 'BUDGET_EXCEEDED' then raise exception 'Limit exceeded after settlement'; end if;
        if (select count(*) from ai_billing.requests where requested_model=v_model)<>3
           or exists (select 1 from ai_billing.requests where request_id=v_d)
           or not exists (select 1 from ai_billing.requests where request_id=v_a and reserved_nano_usd=60 and cost_status='unavailable')
           or not exists (select 1 from ai_billing.requests where request_id=v_b and reserved_nano_usd=40 and estimated_nano_usd=10)
        then raise exception 'Reservation row verification failed'; end if;
        raise notice 'PASS: sequential reservations, exact limit, unavailable hold, settled surplus';
    end if;
end;
$$;
rollback;
-- Interpret only if the entire batch completed without errors.
select 'rollback_check' as verification,
       not exists(select 1 from ai_billing.requests where requested_model='__budget_probe_03e3b1__') as test_rows_absent,
       not exists(select 1 from ai_billing.monthly_budgets where client_id='REPLACE_CLIENT_ID' and month_start=date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')::date) as current_budget_unconfigured,
       count(*) filter (where reserved_nano_usd is not null) as reserved_rows,
       count(*) filter (where cost_status<>'estimated' and reserved_nano_usd is null and started_at>= (date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul') and started_at< ((date_trunc('month',statement_timestamp() at time zone 'Asia/Seoul')+interval '1 month') at time zone 'Asia/Seoul')) as current_legacy_rows
from ai_billing.requests where client_id='REPLACE_CLIENT_ID';
