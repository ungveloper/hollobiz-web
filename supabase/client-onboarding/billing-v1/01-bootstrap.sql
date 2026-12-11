-- Billing schema v1 (STEP 03E-2B-1).
-- NEW client project only. Do NOT rerun in hollobiz-web or cheongmac-ai.
-- Edit v_client below once. No passwords; the role is created NOLOGIN.
-- If objects already exist, the transaction fails instead of overwriting them.
begin;
create schema ai_billing;
revoke all on schema ai_billing from public, anon, authenticated, service_role;
create table ai_billing.requests (
    request_id uuid primary key,
    client_id text not null check (client_id ~ '^[a-z][a-z0-9_-]{0,63}$'),
    actor_user_id uuid not null,
    request_mode text not null check (request_mode in ('json', 'stream')),
    requested_model text not null,
    provider_model text,
    provider_response_id text,
    service_tier text,
    status text not null default 'started' check (status in ('started', 'completed', 'failed', 'cancelled', 'unknown')),
    cost_status text not null default 'pending' check (cost_status in ('pending', 'estimated', 'unavailable')),
    input_tokens bigint check (input_tokens >= 0),
    output_tokens bigint check (output_tokens >= 0),
    total_tokens bigint check (total_tokens >= 0),
    estimated_nano_usd bigint check (estimated_nano_usd >= 0),
    pricing_version text,
    cost_snapshot jsonb check (cost_snapshot is null or jsonb_typeof(cost_snapshot) = 'object'),
    cost_reason text,
    started_at timestamptz not null default now(),
    finished_at timestamptz,
    constraint requests_token_total_check check (
        (input_tokens is null and output_tokens is null and total_tokens is null)
        or (input_tokens is not null and output_tokens is not null and total_tokens is not null
            and input_tokens::numeric + output_tokens::numeric = total_tokens)
    ),
    constraint requests_lifecycle_check check (
        (status = 'started' and finished_at is null and cost_status = 'pending')
        or (status <> 'started' and finished_at is not null and finished_at >= started_at and cost_status <> 'pending')
    ),
    constraint requests_cost_check check (
        (cost_status = 'estimated' and estimated_nano_usd is not null and pricing_version is not null
            and cost_snapshot is not null and provider_model is not null and service_tier is not null
            and total_tokens is not null and cost_reason is null)
        or (cost_status = 'pending' and estimated_nano_usd is null and cost_reason is null)
        or (cost_status = 'unavailable' and estimated_nano_usd is null and cost_reason is not null)
    )
);
create index ai_billing_requests_client_started_idx on ai_billing.requests (client_id, started_at desc);
create index ai_billing_requests_client_status_idx on ai_billing.requests (client_id, status, started_at);
create unique index ai_billing_requests_provider_response_idx on ai_billing.requests (client_id, provider_response_id) where provider_response_id is not null;
alter table ai_billing.requests enable row level security;
revoke all on table ai_billing.requests from public, anon, authenticated, service_role;

do $$
declare
    -- CHANGE THIS VALUE for the new client. The placeholder intentionally fails validation.
    v_client text := 'REPLACE_CLIENT_ID';
    v_role text;
begin
    if v_client !~ '^[a-z][a-z0-9_-]{0,47}$' then
        raise exception 'Invalid client ID (use 1-48 ASCII characters)';
    end if;
    v_role := v_client || '_billing_writer';
    execute format('create role %I nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls', v_role);
    execute format('grant usage on schema ai_billing to %I', v_role);
    execute format('grant select on ai_billing.requests to %I', v_role);
    execute format('grant insert (request_id, client_id, actor_user_id, request_mode, requested_model) on ai_billing.requests to %I', v_role);
    execute format('grant update (provider_model, provider_response_id, service_tier, status, cost_status, input_tokens, output_tokens, total_tokens, estimated_nano_usd, pricing_version, cost_snapshot, cost_reason, finished_at) on ai_billing.requests to %I', v_role);
    execute format('create policy billing_select on ai_billing.requests for select to %I using (client_id = %L)', v_role, v_client);
    execute format('create policy billing_insert on ai_billing.requests for insert to %I with check (client_id = %L and status = ''started'' and cost_status = ''pending'')', v_role, v_client);
    execute format('create policy billing_update on ai_billing.requests for update to %I using (client_id = %L and status = ''started'') with check (client_id = %L and status <> ''started'')', v_role, v_client, v_client);
end;
$$;
commit;
