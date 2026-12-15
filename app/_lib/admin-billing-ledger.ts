import "server-only";

import { randomUUID } from "node:crypto";
import { createClientBillingConnection } from "@/app/_lib/client-billing-db";
import { estimateAdminRequestReservation, estimateOpenAIResponseCost } from "@/app/_lib/openai-pricing";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

type BillingSql = Awaited<ReturnType<ReturnType<typeof createClientBillingConnection>["reserve"]>>;
export type BillingStatus = "completed" | "failed" | "cancelled" | "unknown";
export type BillingOutcome = {
  status: BillingStatus;
  reason: string;
  provider?: Record<string, unknown> | null;
};

// Each write has its own short transaction. Never keep a DB transaction open
// while waiting for OpenAI. Revalidate the actual restricted role and active RLS.
async function writeBilling<T>(clientId: AdminClientId, work: (sql: BillingSql) => Promise<T>): Promise<T> {
  const db = createClientBillingConnection(clientId);
  const deadline = setTimeout(() => { void db.end({ timeout: 0 }).catch(() => undefined); }, 25_000);
  try {
    const sql = await db.reserve();
    try {
      await sql`begin isolation level read committed`;
      try {
        await sql`set local statement_timeout = '10s'`;
        await sql`set local lock_timeout = '3s'`;
        const expected = `${clientId}_billing_writer`;
        const [identity] = await sql<{ allowed: boolean }[]>`
          select current_user::text = ${expected} and session_user::text = ${expected}
            and row_security_active('ai_billing.requests')
            and row_security_active('ai_billing.monthly_budgets')
            and exists (select 1 from pg_roles where rolname = current_user and rolcanlogin
              and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
            and not exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = current_user)
            as allowed`;
        if (identity?.allowed !== true) throw new Error("BILLING_ROLE_INVALID");
        const result = await work(sql);
        await sql`commit`;
        return result;
      } catch (error) {
        await sql`rollback`.catch(() => undefined);
        throw error;
      }
    } finally {
      await sql.release();
    }
  } finally {
    clearTimeout(deadline);
    await db.end({ timeout: 0 }).catch(() => undefined);
  }
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function safeField(value: unknown) {
  return typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value) ? value : null;
}
function token(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function billingFields(outcome: BillingOutcome) {
  const provider = outcome.provider;
  const model = safeField(provider?.model);
  const tier = safeField(provider?.service_tier);
  const providerId = safeField(provider?.id);
  // Only terminal provider usage is evidence. A created/in-progress event may
  // carry no usage or provisional usage; never turn that into a final charge.
  const terminal = provider?.status === "completed" || provider?.status === "incomplete" ||
    provider?.status === "failed" || provider?.status === "cancelled";
  const rawUsage = terminal ? record(provider?.usage) : null;
  const i = rawUsage?.input_tokens, o = rawUsage?.output_tokens, t = rawUsage?.total_tokens;
  const usage = token(i) && token(o) && token(t) && i + o === t ? { i, o, t } : null;
  const cost = rawUsage ? estimateOpenAIResponseCost(model, tier, rawUsage) : null;
  const estimated = cost?.status === "estimated" ? cost : null;
  return {
    providerId, model, tier, usage, estimated,
    reason: estimated ? null : cost?.status === "unavailable" ? cost.reason : outcome.reason,
  };
}

// Direct insert is retained ONLY for the authenticated local rollback-only DB
// verification. Production request starts must use reserveBillingRow instead.
// The role is trusted server-side; the SECURITY INVOKER reservation is not a
// database-wide enforcement boundary against someone holding its DB credentials.
export async function insertBillingRow(sql: BillingSql, requestId: string, clientId: AdminClientId,
  actorUserId: string, mode: "json" | "stream", model: string) {
  const rows = await sql<{ request_id: string }[]>`
    insert into ai_billing.requests (request_id, client_id, actor_user_id, request_mode, requested_model)
    values (${requestId}, ${clientId}, ${actorUserId}, ${mode}, ${model}) returning request_id`;
  if (rows.length !== 1 || rows[0].request_id !== requestId) throw new Error("BILLING_START_FAILED");
}

export type BudgetDenial = "BUDGET_UNCONFIGURED" | "BUDGET_EXCEEDED" | "BUDGET_UNRESOLVED";
export type ReservationDecision = "RESERVED" | BudgetDenial;

export async function reserveBillingRow(sql: BillingSql, requestId: string, clientId: AdminClientId,
  actorUserId: string, mode: "json" | "stream", model: string, amount: number): Promise<ReservationDecision> {
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error("BILLING_RESERVATION_INVALID");
  const rows = await sql<{ decision: string }[]>`
    select ai_billing.reserve_request(${requestId}::uuid, ${clientId}::text, ${actorUserId}::uuid,
      ${mode}::text, ${model}::text, ${String(amount)}::text::bigint) as decision`;
  const decision = rows[0]?.decision;
  if (rows.length !== 1 || (decision !== "RESERVED" && decision !== "BUDGET_UNCONFIGURED" &&
      decision !== "BUDGET_EXCEEDED" && decision !== "BUDGET_UNRESOLVED")) {
    throw new Error("BILLING_RESERVATION_INVALID");
  }
  return decision;
}

export async function lockBillingBudget(sql: BillingSql, clientId: AdminClientId) {
  await sql`select pg_advisory_xact_lock(hashtextextended('ai_billing:budget:v1:' || ${clientId}::text, 0))`;
}

// Keep the JSON document a text wire parameter to avoid double serialization.
export async function finalizeBillingRow(sql: BillingSql, requestId: string, clientId: AdminClientId,
  outcome: BillingOutcome) {
  const f = billingFields(outcome);
  const rows = await sql<{ request_id: string }[]>`
    update ai_billing.requests set
      provider_response_id = ${f.providerId}, provider_model = ${f.model}, service_tier = ${f.tier},
      status = ${outcome.status}, cost_status = ${f.estimated ? "estimated" : "unavailable"},
      input_tokens = ${f.usage?.i ?? null}, output_tokens = ${f.usage?.o ?? null}, total_tokens = ${f.usage?.t ?? null},
      estimated_nano_usd = ${f.estimated?.estimatedNanoUsd ?? null},
      pricing_version = ${f.estimated?.pricingVersion ?? null},
      cost_snapshot = ${f.estimated ? JSON.stringify(f.estimated) : null}::text::jsonb,
      cost_reason = ${f.reason}, finished_at = greatest(clock_timestamp(), started_at)
    where request_id = ${requestId} and client_id = ${clientId} and status = 'started'
    returning request_id`;
  if (rows.length !== 1 || rows[0].request_id !== requestId) throw new Error("BILLING_FINISH_FAILED");
}

// Only a standardized five-character SQLSTATE, never an error message, SQL,
// parameter, connection string, or stack trace.
export function billingSqlState(error: unknown): string {
  const code = error && typeof error === "object" && "code" in error ? error.code : null;
  return typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) ? code : "NO_SQLSTATE";
}

export type BillingRequest = {
  requestId: string;
  finish: (outcome: BillingOutcome) => Promise<boolean>;
};

export type BillingStartResult = { ok: true; billing: BillingRequest } |
  { ok: false; code: BudgetDenial | "BILLING_START_FAILED" | "BUDGET_MODEL_UNSUPPORTED" };

export async function startAdminBillingRequest(clientId: AdminClientId, actorUserId: string,
  mode: "json" | "stream", model: string): Promise<BillingStartResult> {
  const amount = estimateAdminRequestReservation(model);
  if (amount === null) return { ok: false, code: "BUDGET_MODEL_UNSUPPORTED" };
  const requestId = randomUUID();
  try {
    const decision = await writeBilling(clientId, sql => reserveBillingRow(sql, requestId, clientId, actorUserId, mode, model, amount));
    if (decision !== "RESERVED") return { ok: false, code: decision };
  } catch (error) {
    // A lost commit acknowledgment must never trigger a provider request.
    console.error("BILLING_START_FAILED", requestId, billingSqlState(error));
    return { ok: false, code: "BILLING_START_FAILED" };
  }
  let finalizing: Promise<boolean> | undefined;
  return { ok: true, billing: { requestId, finish(outcome) {
    if (finalizing) return finalizing;
    finalizing = (async () => {
      try {
        await writeBilling(clientId, async sql => {
          // Serialize settlement with the same per-client lock as reservation
          // and budget updates. No lock is held while the provider is running.
          await lockBillingBudget(sql, clientId);
          await finalizeBillingRow(sql, requestId, clientId, outcome);
        });
        return true;
      } catch (error) {
        // Keep the reservation held on uncertain settlement. No provider retry.
        console.error("BILLING_FINISH_FAILED", requestId, billingSqlState(error));
        return false;
      }
    })();
    return finalizing;
  } } };
}
