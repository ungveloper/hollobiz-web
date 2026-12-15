import "server-only";

import { randomUUID } from "node:crypto";
import { billingSqlState, finalizeBillingRow, insertBillingRow } from "@/app/_lib/admin-billing-ledger";

import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";
import { createClientBillingConnection } from "@/app/_lib/client-billing-db";

// Same restricted-role checks as billing-v1/03-verify-writer.sql.
// The route supplies only an authenticated, server-selected client ID.
const verifyWriter = `do $$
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
$$;`;

// Run inside the verification transaction. No test row is committed and no
// provider request is sent. Check both the estimated-object and SQL NULL paths.
async function verifyCostWrites(sql: Awaited<ReturnType<ReturnType<typeof createClientBillingConnection>["reserve"]>>,
  clientId: AdminClientId) {
  const actor = randomUUID();
  const estimatedId = randomUUID();
  const unknownId = randomUUID();
  const providerId = `verification_${estimatedId}`;
  await insertBillingRow(sql, estimatedId, clientId, actor, "json", "gpt-6.2-sol");
  await finalizeBillingRow(sql, estimatedId, clientId, {
    status: "completed", reason: "VERIFICATION_ONLY", provider: {
      id: providerId, status: "completed", model: "gpt-6.2-sol", service_tier: "default",
      usage: { input_tokens: 71, output_tokens: 5, total_tokens: 76,
        input_tokens_details: { cached_tokens: 0, cache_write_tokens: 0 },
        output_tokens_details: { reasoning_tokens: 0 } },
    },
  });
  const [estimated] = await sql<{ valid: boolean }[]>`
    select coalesce(status = 'completed' and cost_status = 'estimated'
      and provider_response_id = ${providerId} and provider_model = 'gpt-6.2-sol'
      and service_tier = 'default' and input_tokens = 71 and output_tokens = 5 and total_tokens = 76
      and estimated_nano_usd = 192000 and pricing_version = '2026-12-11-standard'
      and jsonb_typeof(cost_snapshot) = 'object'
      and cost_snapshot->>'estimatedNanoUsd' = estimated_nano_usd::text
      and cost_snapshot->>'pricingVersion' = pricing_version
      and cost_reason is null and finished_at >= started_at, false) as valid
    from ai_billing.requests where request_id = ${estimatedId} and client_id = ${clientId}`;
  if (estimated?.valid !== true) throw new Error("ESTIMATED_COST_CHECK_FAILED");

  await insertBillingRow(sql, unknownId, clientId, actor, "stream", "gpt-6.2-sol");
  await finalizeBillingRow(sql, unknownId, clientId, { status: "unknown", reason: "VERIFICATION_ONLY" });
  const [unknown] = await sql<{ valid: boolean }[]>`
    select coalesce(status = 'unknown' and cost_status = 'unavailable'
      and input_tokens is null and output_tokens is null and total_tokens is null
      and estimated_nano_usd is null and cost_snapshot is null and pricing_version is null
      and cost_reason = 'VERIFICATION_ONLY' and finished_at >= started_at, false) as valid
    from ai_billing.requests where request_id = ${unknownId} and client_id = ${clientId}`;
  if (unknown?.valid !== true) throw new Error("UNAVAILABLE_COST_CHECK_FAILED");
}

export async function verifyClientBillingDb(clientId: AdminClientId) {
  let db: ReturnType<typeof createClientBillingConnection>;
  try {
    db = createClientBillingConnection(clientId);
  } catch {
    return { clientId, ok: false as const, code: "DB_CONFIG_INVALID" };
  }

  // Use a dedicated single-connection client, never an administrator or shared pool.
  // No COMMIT is issued. Success requires a successful explicit ROLLBACK.
  let phase = "DB_CONNECT_FAILED";
  const deadline = setTimeout(() => {
    void db.end({ timeout: 0 }).catch(() => undefined);
  }, 35000);
  try {
    const sql = await db.reserve();
    try {
      const [identity] = await sql<{ role: string; session_role: string }[]>`select current_user::text as role, session_user::text as session_role`;
      phase = "DB_ROLE_MISMATCH";
      const expected = `${clientId}_billing_writer`;
      if (identity?.role !== expected || identity?.session_role !== expected) throw new Error("Unexpected database role");
      phase = "DB_VERIFICATION_FAILED";
      await sql`begin`;
      try {
        await sql`set local statement_timeout = '15s'`;
        await sql`set local lock_timeout = '5s'`;
        await sql.unsafe(verifyWriter);
        phase = "DB_COST_WRITE_FAILED";
        await verifyCostWrites(sql, clientId);
        phase = "DB_ROLLBACK_FAILED";
      } finally {
        // An aborted transaction can also be rolled back. Do not return PASS if rollback fails.
        await sql`rollback`;
      }
      return { clientId, ok: true as const, code: "PASS", checks: {
        role: true, tlsVerified: true, rlsActive: true, ownInsertRead: true,
        crossClientInsertDenied: true, noForeignRowsVisible: true,
        finalization: true, finalizedImmutable: true, deleteDenied: true,
        clientIdUpdateDenied: true, estimatedCostWrite: true, unavailableCostWrite: true, rolledBack: true,
      } };
    } finally {
      await sql.release();
    }
  } catch (error) {
    console.error("BILLING_DB_VERIFICATION_FAILED", clientId, phase, billingSqlState(error));
    // Never serialize driver errors, SQL text, credentials, certificate paths or host names.
    return { clientId, ok: false as const, code: phase };
  } finally {
    clearTimeout(deadline);
    await db.end({ timeout: 0 }).catch(() => undefined);
  }
}
