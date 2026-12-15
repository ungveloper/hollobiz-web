-- STEP 03E-3A. Run once as SQL Editor administrator in the matching client project.
-- Existing requests, role password, and request policies are not modified.
-- Replace REPLACE_CLIENT_ID with the intended client ID before running.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '20s';
do $$
declare
    v_client text := 'REPLACE_CLIENT_ID';
    v_role text;
begin
    if v_client !~ '^[a-z][a-z0-9_-]{0,47}$' then
        raise exception 'Invalid client ID';
    end if;
    v_role := v_client || '_billing_writer';
    if to_regclass('ai_billing.requests') is null
        or (select count(*) from pg_roles where rolname ~ '^[a-z][a-z0-9_-]{0,47}_billing_writer$') <> 1
        or not exists (select 1 from pg_roles where rolname = v_role and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
        or exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = v_role)
        or not exists (select 1 from pg_class where oid = to_regclass('ai_billing.requests') and relrowsecurity)
        or (select count(*) from pg_policies where schemaname = 'ai_billing' and tablename = 'requests' and v_role = any(roles)) <> 3
    then raise exception 'Expected billing role/policies not found; wrong project or incomplete bootstrap'; end if;
    if to_regclass('ai_billing.monthly_budgets') is not null then
        raise exception 'Monthly budgets already exist; do not rerun migration';
    end if;
    create table ai_billing.monthly_budgets (
        client_id text not null,
        month_start date not null check (isfinite(month_start) and extract(day from month_start) = 1),
        limit_nano_usd bigint not null check (limit_nano_usd >= 0),
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        primary key (client_id, month_start)
    );
    execute format('alter table ai_billing.monthly_budgets add constraint monthly_budgets_client_check check (client_id = %L)', v_client);
    alter table ai_billing.monthly_budgets enable row level security;
    revoke all on table ai_billing.monthly_budgets from public, anon, authenticated, service_role;
    execute format('revoke all on table ai_billing.monthly_budgets from %I', v_role);
    execute format('grant select on table ai_billing.monthly_budgets to %I', v_role);
    execute format('create policy monthly_budget_select on ai_billing.monthly_budgets for select to %I using (client_id = %L)', v_role, v_client);
    if not has_table_privilege(v_role, 'ai_billing.monthly_budgets', 'SELECT')
        or has_table_privilege(v_role, 'ai_billing.monthly_budgets', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
        or has_any_column_privilege(v_role, 'ai_billing.monthly_budgets', 'INSERT, UPDATE, REFERENCES')
        or exists (select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and
            (has_table_privilege(a.oid,'ai_billing.monthly_budgets','SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
                or has_any_column_privilege(a.oid,'ai_billing.monthly_budgets','SELECT, INSERT, UPDATE, REFERENCES')))
    then raise exception 'Unexpected budget privileges'; end if;
end;
$$;
commit;
-- No budget is inserted. A missing month is unconfigured, never zero or unlimited.
