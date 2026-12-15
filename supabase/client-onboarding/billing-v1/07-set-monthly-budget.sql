-- Optional administrator operation ONLY after choosing the amount and month.
-- Replace all three placeholders. Example month: 2026-12; amount: 10.50 (USD).
-- 0 is an explicit zero limit. Missing row = unconfigured. No automatic rollover.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';
do $$
declare
    v_client text := 'REPLACE_CLIENT_ID';
    v_month_text text := 'REPLACE_MONTH';
    v_usd_text text := 'REPLACE_BUDGET_USD';
    v_month date;
    v_nano numeric;
begin
    if v_client !~ '^[a-z][a-z0-9_-]{0,47}$'
        or (select count(*) from pg_roles where rolname ~ '^[a-z][a-z0-9_-]{0,47}_billing_writer$') <> 1
        or not exists (select 1 from pg_roles where rolname = v_client || '_billing_writer')
        or not exists (select 1 from pg_policies where schemaname='ai_billing' and tablename='monthly_budgets'
            and policyname='monthly_budget_select' and (v_client || '_billing_writer') = any(roles))
    then raise exception 'Wrong client or budget migration missing'; end if;
    if v_month_text !~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then raise exception 'Use YYYY-MM'; end if;
    if v_usd_text !~ '^(0|[1-9][0-9]{0,9})([.][0-9]{1,9})?$' then raise exception 'Use nonnegative USD decimal, at most 9 decimal places'; end if;
    v_month := (v_month_text || '-01')::date;
    v_nano := v_usd_text::numeric * 1000000000;
    if v_nano > 9223372036854775807 then raise exception 'Budget exceeds bigint range'; end if;
    -- Serialize with reservation and settlement transactions (STEP 03E-3B).
    perform pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:' || v_client,0));
    insert into ai_billing.monthly_budgets (client_id, month_start, limit_nano_usd)
    values (v_client, v_month, v_nano::bigint)
    on conflict (client_id, month_start) do update
        set limit_nano_usd = excluded.limit_nano_usd, updated_at = clock_timestamp();
end;
$$;
commit;
-- STEP 03E-3B-2A: application enforcement uses this month's limit. Lowering a limit
-- does not cancel in-flight calls or erase costs. Use this locked setter only.
select client_id, month_start, limit_nano_usd::numeric / 1000000000 as limit_usd, updated_at
from ai_billing.monthly_budgets
order by month_start desc;
