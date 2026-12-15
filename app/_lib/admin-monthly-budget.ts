import "server-only";

import { createClientBillingConnection } from "@/app/_lib/client-billing-db";
import { billingSqlState } from "@/app/_lib/admin-billing-ledger";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

type BudgetRow = {
  client_id: string;
  month_start: string;
  limit_nano_usd: string | null;
  known_nano_usd: string;
  held_nano_usd: string;
  unreserved_count: string;
  request_count: string;
  estimated_count: string;
  pending_count: string;
  unavailable_count: string;
};

function integer(value: unknown): bigint {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) throw new Error("BUDGET_ROW_INVALID");
  return BigInt(value);
}

function usd(nano: bigint) {
  const digits = nano.toString();
  const negative = digits.startsWith("-");
  const padded = (negative ? digits.slice(1) : digits).padStart(10, "0");
  return `${negative ? "-" : ""}${padded.slice(0, -9)}.${padded.slice(-9)}`;
}

// All monetary integers remain exact and JSON-safe, even beyond JS Number range.
export function summarizeMonthlyBudget(clientId: AdminClientId, row: BudgetRow) {
  if (row.client_id !== clientId || !/^[1-9][0-9]{3}-(0[1-9]|1[0-2])-01$/.test(row.month_start)) {
    throw new Error("BUDGET_ROW_INVALID");
  }
  const limit = row.limit_nano_usd === null ? null : integer(row.limit_nano_usd);
  const known = integer(row.known_nano_usd);
  const held = integer(row.held_nano_usd);
  const unreserved = integer(row.unreserved_count);
  const total = integer(row.request_count);
  const estimated = integer(row.estimated_count);
  const pending = integer(row.pending_count);
  const unavailable = integer(row.unavailable_count);
  if (total !== estimated + pending + unavailable) throw new Error("BUDGET_ROW_INVALID");
  const unresolved = pending + unavailable;
  if (unreserved > unresolved || (unresolved === unreserved && held !== BigInt(0)) ||
      (unresolved > unreserved && held === BigInt(0))) throw new Error("BUDGET_ROW_INVALID");
  const afterKnown = limit === null ? null : limit - known;
  const afterHolds = afterKnown === null ? null : afterKnown - held;
  return {
    clientId, monthStart: row.month_start, timeZone: "Asia/Seoul", currency: "USD",
    budgetStatus: limit === null ? "unconfigured" : "configured",
    limitNanoUsd: limit?.toString() ?? null,
    limitUsd: limit === null ? null : usd(limit),
    knownEstimatedNanoUsd: known.toString(), knownEstimatedUsd: usd(known),
    requestCount: total.toString(), estimatedCount: estimated.toString(),
    pendingCount: pending.toString(), unavailableCount: unavailable.toString(),
    hasUnresolvedCosts: unresolved > BigInt(0),
    // This is not a spendable balance or a provider invoice. Negative values are preserved.
    remainingAfterKnownCostsUsd: afterKnown === null ? null : usd(afterKnown),
    remainingEstimatedUsd: afterKnown === null || unresolved > BigInt(0) ? null : usd(afterKnown),
    heldReservationNanoUsd: held.toString(), heldReservationUsd: usd(held),
    unreservedUnresolvedCount: unreserved.toString(),
    remainingAfterReservationsUsd: afterHolds === null || unreserved > BigInt(0) ? null : usd(afterHolds),
    enforcementEnabled: true,
  };
}

// Read-only, using the existing tenant-specific restricted connection. Never call AI.
export async function readAdminMonthlyBudget(clientId: AdminClientId) {
  try {
    const db = createClientBillingConnection(clientId);
    const deadline = setTimeout(() => { void db.end({ timeout: 0 }).catch(() => undefined); }, 25_000);
    try {
      const sql = await db.reserve();
      try {
        await sql`begin read only`;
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
              and has_table_privilege(current_user, 'ai_billing.monthly_budgets', 'SELECT')
              and not has_table_privilege(current_user, 'ai_billing.monthly_budgets', 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
              and not has_any_column_privilege(current_user, 'ai_billing.monthly_budgets', 'INSERT, UPDATE, REFERENCES') as allowed`;
          if (identity?.allowed !== true) throw new Error("BUDGET_ROLE_INVALID");
          // One statement snapshot, KST calendar month, attributed by request start time.
          const rows = await sql<BudgetRow[]>`
            with period as (
              select date_trunc('month', statement_timestamp() at time zone 'Asia/Seoul')::date as month_start
            ), usage_totals as (
              select coalesce(sum(r.estimated_nano_usd) filter (where r.cost_status = 'estimated'), 0)::text as known_nano_usd,
                coalesce(sum(r.reserved_nano_usd) filter (where r.cost_status <> 'estimated'), 0)::text as held_nano_usd,
                (count(*) filter (where r.cost_status <> 'estimated' and r.reserved_nano_usd is null))::text as unreserved_count,
                count(*)::text as request_count,
                (count(*) filter (where r.cost_status = 'estimated'))::text as estimated_count,
                (count(*) filter (where r.cost_status = 'pending'))::text as pending_count,
                (count(*) filter (where r.cost_status = 'unavailable'))::text as unavailable_count
              from ai_billing.requests r cross join period p
              where r.client_id = ${clientId}
                and r.started_at >= (p.month_start::timestamp at time zone 'Asia/Seoul')
                and r.started_at < ((p.month_start + interval '1 month') at time zone 'Asia/Seoul')
            )
            select ${clientId}::text as client_id, to_char(p.month_start, 'YYYY-MM-DD') as month_start,
              b.limit_nano_usd::text as limit_nano_usd, u.*
            from period p cross join usage_totals u
            left join ai_billing.monthly_budgets b on b.client_id = ${clientId} and b.month_start = p.month_start`;
          if (rows.length !== 1) throw new Error("BUDGET_ROW_INVALID");
          const summary = summarizeMonthlyBudget(clientId, rows[0]);
          await sql`commit`;
          return { ok: true as const, ...summary };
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
  } catch (error) {
    console.error("BUDGET_READ_FAILED", clientId, billingSqlState(error));
    return { ok: false as const, clientId, code: "BUDGET_READ_FAILED" };
  }
}
