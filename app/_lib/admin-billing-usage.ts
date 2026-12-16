import "server-only";

import { createClientBillingConnection } from "@/app/_lib/client-billing-db";
import { billingSqlState } from "@/app/_lib/admin-billing-ledger";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { createNewClientRuntimeConnection, type NewClientRuntime } from "@/app/_lib/new-client-runtime";

const metrics = ["request_count", "estimated_count", "pending_count", "unavailable_count",
  "known_nano_usd", "held_nano_usd", "unreserved_count", "unknown_token_count",
  "input_tokens", "output_tokens", "total_tokens"] as const;
type Metric = typeof metrics[number];
type UsageRow = Record<Metric, string> & {
  client_id: string; today: string; kind: string; period_start: string;
};

function invalid(): never { throw new Error("USAGE_ROW_INVALID"); }
function integer(value: unknown) {
  if (typeof value !== "string" || !/^(0|[1-9][0-9]*)$/.test(value)) invalid();
  return BigInt(value);
}
function usd(nano: bigint) {
  const digits = nano.toString().padStart(10, "0");
  return `${digits.slice(0, -9)}.${digits.slice(-9)}`;
}
function amounts(row: UsageRow): Record<Metric, bigint> {
  const values = Object.fromEntries(metrics.map(key => [key, integer(row[key])])) as Record<Metric, bigint>;
  const v = values;
  const unresolved = v.pending_count + v.unavailable_count;
  if (v.request_count !== v.estimated_count + unresolved || v.unreserved_count > unresolved ||
      v.unknown_token_count > unresolved || v.input_tokens + v.output_tokens !== v.total_tokens ||
      (v.estimated_count === BigInt(0) && v.known_nano_usd !== BigInt(0)) ||
      (unresolved === v.unreserved_count ? v.held_nano_usd !== BigInt(0) : v.held_nano_usd === BigInt(0)) ||
      (v.request_count === v.unknown_token_count && v.total_tokens !== BigInt(0))) invalid();
  return v;
}
function bucket(periodStart: string, v: Record<Metric, bigint>) {
  const unresolved = v.pending_count + v.unavailable_count;
  return {
    periodStart, requestCount: v.request_count.toString(), estimatedCount: v.estimated_count.toString(),
    pendingCount: v.pending_count.toString(), unavailableCount: v.unavailable_count.toString(),
    hasUnresolvedCosts: unresolved !== BigInt(0),
    knownEstimatedNanoUsd: v.known_nano_usd.toString(), knownEstimatedUsd: usd(v.known_nano_usd),
    totalEstimatedUsd: unresolved === BigInt(0) ? usd(v.known_nano_usd) : null,
    heldReservationNanoUsd: v.held_nano_usd.toString(), heldReservationUsd: usd(v.held_nano_usd),
    unreservedUnresolvedCount: v.unreserved_count.toString(),
    unknownUsageCount: v.unknown_token_count.toString(),
    knownInputTokens: v.input_tokens.toString(), knownOutputTokens: v.output_tokens.toString(),
    knownTotalTokens: v.total_tokens.toString(),
  };
}

// Only the database calendar date is authoritative. All amounts/counts remain exact decimal strings.
export function summarizeBillingUsage(clientId: string, rows: UsageRow[]) {
  const today = rows[0]?.today;
  if (!today || !/^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$/.test(today)) invalid();
  const date = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== today) invalid();
  const monthStart = `${today.slice(0, 7)}-01`;
  const yearStart = `${today.slice(0, 4)}-01-01`;
  const dayKeys = Array.from({ length: date.getUTCDate() }, (_, i) => `${today.slice(0, 7)}-${String(i + 1).padStart(2, "0")}`);
  const monthKeys = Array.from({ length: date.getUTCMonth() + 1 }, (_, i) => `${today.slice(0, 4)}-${String(i + 1).padStart(2, "0")}-01`);
  const map = new Map<string, Record<Metric, bigint>>();
  for (const row of rows) {
    if (row.client_id !== clientId || row.today !== today ||
        !(row.kind === "day" ? dayKeys.includes(row.period_start) : row.kind === "month" && monthKeys.includes(row.period_start))) invalid();
    const key = `${row.kind}:${row.period_start}`;
    if (map.has(key)) invalid();
    map.set(key, amounts(row));
  }
  if (map.size !== dayKeys.length + monthKeys.length) invalid();
  function read(kind: string, key: string) { return map.get(`${kind}:${key}`) ?? invalid(); }
  const current = read("month", monthStart);
  for (const metric of metrics) {
    if (dayKeys.reduce((sum, key) => sum + read("day", key)[metric], BigInt(0)) !== current[metric]) invalid();
  }
  return {
    clientId, timeZone: "Asia/Seoul", currency: "USD", attribution: "started_at",
    asOfDate: today, monthStart, yearStart,
    daily: dayKeys.map(key => bucket(key, read("day", key))),
    monthly: monthKeys.map(key => bucket(key, read("month", key))),
  };
}

export async function readAdminBillingUsage(clientId: string, config?: NewClientRuntime) {
  try {
    if (config ? config.id !== clientId || isBudgetClient(clientId) : !isBudgetClient(clientId)) throw Error("DB_CONFIG_INVALID");
    const db = config ? createNewClientRuntimeConnection(config,"writer") : isBudgetClient(clientId) ? createClientBillingConnection(clientId) : (()=>{throw Error("DB_CONFIG_INVALID")})();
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
              and exists (select 1 from pg_roles where rolname = current_user and rolcanlogin
                and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
              and not exists (select 1 from pg_auth_members m join pg_roles r on r.oid = m.member where r.rolname = current_user)
              and has_table_privilege(current_user, 'ai_billing.requests', 'SELECT') as allowed`;
          if (identity?.allowed !== true) throw new Error("USAGE_ROLE_INVALID");
          if (config) {
            const [access]=await sql<{allowed:boolean}[]>`select exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_billing.inspect_installation_v1()') and p.prosecdef and p.provolatile='s' and r.rolname=${`${clientId}_install_inspect`} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and has_function_privilege(a.oid,p.oid,'EXECUTE')))
              and not has_schema_privilege(current_user,'ai_billing','CREATE')
              and not has_table_privilege(current_user,'ai_billing.requests','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              and not has_any_column_privilege(current_user,'ai_billing.requests','INSERT,UPDATE,REFERENCES') as allowed`;
            if(access?.allowed!==true)throw Error("TENANT_INSPECTOR_INVALID");
            const [probe] = await sql<{result:{identity?:boolean;tables?:boolean;isolated?:boolean}}[]>`select ai_billing.inspect_installation_v1() as result`;
            if (probe?.result?.identity!==true || probe.result.tables!==true || probe.result.isolated!==true) throw Error("TENANT_IDENTITY_INVALID");
          }
          // Single statement snapshot; local calendar dates, UTC instants for indexed filtering.
          // Pending or unavailable costs are never imputed as zero. Sums are known subtotals only.
          const rows = await sql<UsageRow[]>`
            with period as (
              select t::date as today, date_trunc('month', t)::date as month_start,
                date_trunc('year', t)::date as year_start
              from (select statement_timestamp() at time zone 'Asia/Seoul' as t) local_clock
            ), local_rows as (
              select (r.started_at at time zone 'Asia/Seoul')::date as day_start,
                date_trunc('month', r.started_at at time zone 'Asia/Seoul')::date as month_start,
                r.cost_status, r.estimated_nano_usd, r.reserved_nano_usd,
                r.input_tokens, r.output_tokens, r.total_tokens
              from ai_billing.requests r cross join period p
              where r.client_id = ${clientId}
                and r.started_at >= (p.year_start::timestamp at time zone 'Asia/Seoul')
                and r.started_at < ((p.today + 1)::timestamp at time zone 'Asia/Seoul')
            ), totals as (
              select case when grouping(day_start) = 0 then 'day' else 'month' end as kind,
                coalesce(day_start, month_start) as period_start,
                count(*) as request_count,
                count(*) filter (where cost_status = 'estimated') as estimated_count,
                count(*) filter (where cost_status = 'pending') as pending_count,
                count(*) filter (where cost_status = 'unavailable') as unavailable_count,
                sum(estimated_nano_usd) filter (where cost_status = 'estimated') as known_nano_usd,
                sum(reserved_nano_usd) filter (where cost_status <> 'estimated') as held_nano_usd,
                count(*) filter (where cost_status <> 'estimated' and reserved_nano_usd is null) as unreserved_count,
                count(*) filter (where total_tokens is null) as unknown_token_count,
                sum(input_tokens) as input_tokens, sum(output_tokens) as output_tokens, sum(total_tokens) as total_tokens
              from local_rows group by grouping sets ((day_start), (month_start))
            ), buckets as (
              select 'day' as kind, p.month_start + d.i as period_start
              from period p cross join lateral generate_series(0, p.today - p.month_start) d(i)
              union all
              select 'month' as kind, (p.year_start + m.i * interval '1 month')::date as period_start
              from period p cross join lateral generate_series(0, extract(month from p.today)::integer - 1) m(i)
            )
            select ${clientId}::text as client_id, to_char(p.today, 'YYYY-MM-DD') as today,
              b.kind, to_char(b.period_start, 'YYYY-MM-DD') as period_start,
              coalesce(t.request_count, 0)::text as request_count,
              coalesce(t.estimated_count, 0)::text as estimated_count,
              coalesce(t.pending_count, 0)::text as pending_count,
              coalesce(t.unavailable_count, 0)::text as unavailable_count,
              coalesce(t.known_nano_usd, 0)::text as known_nano_usd,
              coalesce(t.held_nano_usd, 0)::text as held_nano_usd,
              coalesce(t.unreserved_count, 0)::text as unreserved_count,
              coalesce(t.unknown_token_count, 0)::text as unknown_token_count,
              coalesce(t.input_tokens, 0)::text as input_tokens,
              coalesce(t.output_tokens, 0)::text as output_tokens,
              coalesce(t.total_tokens, 0)::text as total_tokens
            from buckets b cross join period p left join totals t on t.kind = b.kind and t.period_start = b.period_start`;
          const summary = summarizeBillingUsage(clientId, rows);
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
    console.error("USAGE_READ_FAILED", clientId, billingSqlState(error));
    return { ok: false as const, clientId, code: "USAGE_READ_FAILED" };
  }
}
