-- Run with the actual restricted LOGIN account (psql -X -v ON_ERROR_STOP=1).
-- No provider requests. All test rows are rolled back, even on error when psql exits.
begin;
set local statement_timeout = '15s';
set local lock_timeout = '5s';
do $$
declare
    v_client text := regexp_replace(current_user::text, '_billing_writer$', '');
    v_other text;
    v_id uuid := gen_random_uuid();
    v_count bigint;
begin
    if current_user <> session_user or current_user::text !~ '^[a-z][a-z0-9_-]{0,47}_billing_writer$' then
        raise exception 'Connect as actual billing writer, not as administrator';
    end if;
    if not exists (select 1 from pg_roles where rolname = current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls)) then
        raise exception 'Unexpected role privileges';
    end if;
    if exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = current_user) then
        raise exception 'Unexpected role membership';
    end if;
    if not row_security_active('ai_billing.requests') then
        raise exception 'RLS is not active for this connection';
    end if;
    v_other := case when v_client = 'hollobiz' then 'cheongmaek' else 'hollobiz' end;
    insert into ai_billing.requests (request_id, client_id, actor_user_id, request_mode, requested_model)
    values (v_id, v_client, gen_random_uuid(), 'json', 'verification-only');
    select count(*) into v_count from ai_billing.requests where request_id = v_id and status = 'started';
    if v_count <> 1 then raise exception 'Own row not visible'; end if;
    begin
        insert into ai_billing.requests (request_id, client_id, actor_user_id, request_mode, requested_model)
        values (gen_random_uuid(), v_other, gen_random_uuid(), 'json', 'verification-only');
        raise exception 'Cross-client insert unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    if exists (select 1 from ai_billing.requests where client_id <> v_client) then
        raise exception 'Cross-client row visible';
    end if;
    update ai_billing.requests set status = 'unknown', cost_status = 'unavailable', cost_reason = 'verification-only', finished_at = clock_timestamp() where request_id = v_id;
    get diagnostics v_count = row_count;
    if v_count <> 1 then raise exception 'Finalization failed'; end if;
    update ai_billing.requests set cost_reason = 'unexpected-change' where request_id = v_id;
    get diagnostics v_count = row_count;
    if v_count <> 0 then raise exception 'Finalized row was mutable'; end if;
    begin
        delete from ai_billing.requests where request_id = v_id;
        raise exception 'Delete unexpectedly succeeded';
    exception when insufficient_privilege then null;
    end;
    if has_column_privilege(current_user, 'ai_billing.requests', 'client_id', 'UPDATE') then
        raise exception 'Client ID update unexpectedly allowed';
    end if;
    raise notice 'PASS: % | own insert/read, RLS active, cross-client insert denied, finalization, immutable final row, delete denied', current_user;
end;
$$;
rollback;
