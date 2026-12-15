-- Administrator-only migration verification. No OpenAI call. All test writes rolled back.
-- Replace REPLACE_CLIENT_ID. Run the ENTIRE file together.
begin;
set local statement_timeout = '15s';
set local lock_timeout = '5s';
do $$
declare
    v_client text := 'REPLACE_CLIENT_ID';
    v_role text;
    v_test_month date := date '9999-12-01';
    v_count bigint;
begin
    if v_client !~ '^[a-z][a-z0-9_-]{0,47}$' then raise exception 'Invalid client ID'; end if;
    v_role := v_client || '_billing_writer';
    if not exists (select 1 from pg_roles where rolname=v_role and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
        or exists (select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=v_role)
        or not exists (select 1 from pg_class where oid='ai_billing.monthly_budgets'::regclass and relrowsecurity and relowner <> (select oid from pg_roles where rolname=v_role))
        or (select count(*) from pg_policies where schemaname='ai_billing' and tablename='monthly_budgets') <> 1
        or not exists (select 1 from pg_policies where schemaname='ai_billing' and tablename='monthly_budgets' and policyname='monthly_budget_select' and cmd='SELECT' and roles=array[v_role::name])
        or not has_table_privilege(v_role,'ai_billing.monthly_budgets','SELECT')
        or has_table_privilege(v_role,'ai_billing.monthly_budgets','INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_any_column_privilege(v_role,'ai_billing.monthly_budgets','INSERT, UPDATE, REFERENCES')
        or exists (select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and
            (has_table_privilege(a.oid,'ai_billing.monthly_budgets','SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER') or has_any_column_privilege(a.oid,'ai_billing.monthly_budgets','SELECT, INSERT, UPDATE, REFERENCES')))
    then raise exception 'Budget privilege verification failed'; end if;
    if exists (select 1 from ai_billing.monthly_budgets where month_start=v_test_month) then raise exception 'Test month already exists; no test writes'; end if;
    insert into ai_billing.monthly_budgets(client_id,month_start,limit_nano_usd) values(v_client,v_test_month,10000000000);
    insert into ai_billing.monthly_budgets(client_id,month_start,limit_nano_usd) values(v_client,v_test_month,0)
    on conflict(client_id,month_start) do update set limit_nano_usd=excluded.limit_nano_usd, updated_at=clock_timestamp();
    select count(*) into v_count from ai_billing.monthly_budgets where client_id=v_client and month_start=v_test_month and limit_nano_usd=0;
    if v_count<>1 then raise exception 'Budget upsert/zero check failed'; end if;
    begin
        update ai_billing.monthly_budgets set limit_nano_usd=-1 where client_id=v_client and month_start=v_test_month;
        raise exception 'Negative limit unexpectedly allowed';
    exception when check_violation then null; end;
    begin
        insert into ai_billing.monthly_budgets(client_id,month_start,limit_nano_usd) values(v_client,v_test_month+1,0);
        raise exception 'Non-month-start unexpectedly allowed';
    exception when check_violation then null; end;
    begin
        insert into ai_billing.monthly_budgets(client_id,month_start,limit_nano_usd) values(v_client || '_other',v_test_month,0);
        raise exception 'Foreign client unexpectedly allowed';
    exception when check_violation then null; end;
    raise notice 'PASS: budget ACL, RLS policy, insert/upsert, explicit zero, invalid month/negative/foreign client rejection';
end;
$$;
rollback;
-- Read this result only if the entire batch completed without error.
select 'rollback_check' as verification,
    not exists(select 1 from ai_billing.monthly_budgets where month_start=date '9999-12-01') as test_row_absent,
    (select count(*) from ai_billing.monthly_budgets) as configured_months;
