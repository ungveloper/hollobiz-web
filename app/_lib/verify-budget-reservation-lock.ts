import "server-only";

import { randomUUID } from "node:crypto";
import { billingSqlState, reserveBillingRow } from "@/app/_lib/admin-billing-ledger";
import { createClientBillingConnection } from "@/app/_lib/client-billing-db";
import { estimateAdminRequestReservation } from "@/app/_lib/openai-pricing";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

type Sql = Awaited<ReturnType<ReturnType<typeof createClientBillingConnection>["reserve"]>>;

// A dedicated connection per transaction. Every probe is rolled back, even if
// the test preconditions are not met. Never commit synthetic costs or call AI.
async function probeTransaction<T>(clientId: AdminClientId, work: (sql: Sql, pid: number) => Promise<T>): Promise<T> {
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
        const [row] = await sql<{ allowed: boolean; pid: number }[]>`
          select current_user::text = ${expected} and session_user::text = ${expected}
            and row_security_active('ai_billing.requests') and row_security_active('ai_billing.monthly_budgets')
            and exists (select 1 from pg_roles where rolname=current_user and rolcanlogin
              and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
            and not exists (select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user)
            as allowed, pg_backend_pid() as pid`;
        if (row?.allowed !== true || !Number.isInteger(row.pid)) throw new Error("RESERVATION_PROBE_ROLE_INVALID");
        return await work(sql, row.pid);
      } finally {
        // A lock timeout leaves an aborted transaction; rollback is mandatory.
        await sql`rollback`;
      }
    } finally {
      await sql.release();
    }
  } finally {
    clearTimeout(deadline);
    await db.end({ timeout: 0 }).catch(() => undefined);
  }
}

export async function verifyBudgetReservationLock(clientId: AdminClientId) {
  let phase = "RESERVATION_PROBE_FAILED";
  const actor = randomUUID();
  const ids = [randomUUID(), randomUUID(), randomUUID()];
  const amount = estimateAdminRequestReservation("gpt-6.2-sol");
  if (amount === null) return { ok: false as const, clientId, code: "RESERVATION_PROBE_MODEL_INVALID" };
  const reserve = (sql: Sql, id: string) => reserveBillingRow(sql, id, clientId, actor, "json", "gpt-6.2-sol", amount);
  try {
    // Session A executes the real function and holds its xact lock even on denial.
    await probeTransaction(clientId, async (first, firstPid) => {
      phase = "RESERVATION_PROBE_REQUIRES_UNCONFIGURED";
      if (await reserve(first, ids[0]) !== "BUDGET_UNCONFIGURED") throw new Error("Unexpected budget state");
      phase = "RESERVATION_PROBE_CONTENTION_FAILED";
      await probeTransaction(clientId, async (second, secondPid) => {
        if (firstPid === secondPid) throw new Error("Expected separate DB backends");
        await second`set local lock_timeout = '500ms'`;
        try {
          await reserve(second, ids[1]);
        } catch (error) {
          if (billingSqlState(error) === "55P03") return;
          throw error;
        }
        throw new Error("Reservation did not wait for lock");
      });
      phase = "RESERVATION_PROBE_ROLLBACK_FAILED";
    });
    phase = "RESERVATION_PROBE_RELEASE_FAILED";
    await probeTransaction(clientId, async sql => {
      // Session A rolled back; a fresh call must no longer time out.
      if (await reserve(sql, ids[2]) !== "BUDGET_UNCONFIGURED") throw new Error("Unexpected budget state");
      const [row] = await sql<{ absent: boolean }[]>`
        select not exists(select 1 from ai_billing.requests where request_id in
          (${ids[0]}::uuid, ${ids[1]}::uuid, ${ids[2]}::uuid)) as absent`;
      if (row?.absent !== true) throw new Error("Unexpected test row");
    });
    return { ok: true as const, clientId, code: "PASS", checks: {
      restrictedWriter: true, unconfiguredDenied: true, separateBackends: true,
      contentionTimeout: true, lockReleased: true, testRowsAbsent: true, rolledBack: true,
    } };
  } catch (error) {
    console.error("RESERVATION_PROBE_FAILED", clientId, phase, billingSqlState(error));
    return { ok: false as const, clientId, code: phase };
  }
}
