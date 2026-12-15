import "server-only";

import { randomUUID } from "node:crypto";
import { billingSqlState, reserveBillingRow } from "@/app/_lib/admin-billing-ledger";
import { estimateAdminRequestReservation } from "@/app/_lib/openai-pricing";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";
import { createClientBillingConnection } from "@/app/_lib/client-billing-db";

// Restricted login: prove direct writes are denied, and only the narrow
// functions can execute. Funded reservation/settlement is tested in migration
// subtransactions, not by adding a production budget or calling OpenAI here.
export async function verifyClientBillingDb(clientId: AdminClientId) {
  let phase = "DB_CONFIG_INVALID";
  try {
    const db = createClientBillingConnection(clientId);
    const deadline = setTimeout(() => { void db.end({ timeout: 0 }).catch(() => undefined); }, 35_000);
    try {
      phase = "DB_CONNECT_FAILED";
      const sql = await db.reserve();
      try {
        await sql`begin isolation level read committed`;
        try {
          await sql`set local statement_timeout = '10s'`;
          await sql`set local lock_timeout = '3s'`;
          phase = "DB_RESTRICTED_ROLE_FAILED";
          const expected = `${clientId}_billing_writer`;
          const executor = `${clientId}_billing_executor`;
          const [row] = await sql<{ allowed: boolean }[]>`
            select current_user::text = ${expected} and session_user::text = ${expected}
              and row_security_active('ai_billing.requests') and row_security_active('ai_billing.monthly_budgets')
              and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin
                and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
              and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user)
              and not pg_has_role(current_user, ${executor}, 'MEMBER')
              and not has_schema_privilege(current_user,'ai_billing','CREATE')
              and has_table_privilege(current_user,'ai_billing.requests','SELECT')
              and has_table_privilege(current_user,'ai_billing.monthly_budgets','SELECT')
              and not has_table_privilege(current_user,'ai_billing.requests','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              and not has_any_column_privilege(current_user,'ai_billing.requests','INSERT,UPDATE,REFERENCES')
              and not has_table_privilege(current_user,'ai_billing.monthly_budgets','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
              and not has_any_column_privilege(current_user,'ai_billing.monthly_budgets','INSERT,UPDATE,REFERENCES')
              and (select count(*)=2 from pg_proc p join pg_roles r on r.oid=p.proowner
                where p.oid in (to_regprocedure('ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)'),
                  to_regprocedure('ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)'))
                and r.rolname=${executor} and p.prosecdef and not (r.rolcanlogin or r.rolsuper or r.rolbypassrls or r.rolcreaterole or r.rolcreatedb or r.rolinherit or r.rolreplication)
                and has_function_privilege(current_user,p.oid,'EXECUTE')
                and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and has_function_privilege(a.oid,p.oid,'EXECUTE')))
              and not exists(select 1 from ai_billing.requests where client_id<>${clientId})
              and not exists(select 1 from ai_billing.monthly_budgets where client_id<>${clientId}) as allowed`;
          if (row?.allowed !== true) throw new Error("RESTRICTED_ROLE_INVALID");
          phase = "DB_DIRECT_WRITE_PROBE_FAILED";
          // Every statement is inside a PL/pgSQL exception block. The outer
          // transaction also rolls back, including on any unexpected success.
          await sql.unsafe(`do $$ begin
            begin
              insert into ai_billing.requests(request_id,client_id,actor_user_id,request_mode,requested_model)
              values(gen_random_uuid(),regexp_replace(current_user::text,'_billing_writer$',''),gen_random_uuid(),'json','verification-only');
              raise exception 'Unexpected direct INSERT';
            exception when insufficient_privilege then null; end;
            begin
              update ai_billing.requests set cost_reason='verification-only' where false;
              raise exception 'Unexpected direct UPDATE';
            exception when insufficient_privilege then null; end;
            begin
              delete from ai_billing.requests where false;
              raise exception 'Unexpected direct DELETE';
            exception when insufficient_privilege then null; end;
            begin
              update ai_billing.monthly_budgets set limit_nano_usd=0 where false;
              raise exception 'Unexpected budget UPDATE';
            exception when insufficient_privilege then null; end;
          end; $$;`);
          phase = "DB_FUNCTION_PROBE_FAILED";
          const id = randomUUID();
          const actor = randomUUID();
          const amount = estimateAdminRequestReservation("gpt-6.2-sol");
          if (amount === null || await reserveBillingRow(sql, id, clientId, actor, "json", "gpt-6.2-sol", amount) !== "BUDGET_UNCONFIGURED") {
            throw new Error("EXPECTED_UNCONFIGURED");
          }
          const [bad] = await sql<{ decision: string }[]>`
            select ai_billing.reserve_request(${id}::uuid,${clientId}::text,${actor}::uuid,'json','gpt-6.2-sol',1::bigint) as decision`;
          const [foreign] = await sql<{ decision: string }[]>`
            select ai_billing.reserve_request(${id}::uuid,${clientId === "hollobiz" ? "cheongmaek" : "hollobiz"}::text,${actor}::uuid,'json','gpt-6.2-sol',${String(amount)}::text::bigint) as decision`;
          const [absent] = await sql<{ request_id: string | null }[]>`
            select ai_billing.finalize_request(${id}::uuid,${clientId}::text,'unknown','unavailable',null,null,null,null,null,null,null,null,null,'VERIFICATION_ONLY')::text as request_id`;
          const [unchanged] = await sql<{ absent: boolean }[]>`select not exists(select 1 from ai_billing.requests where request_id=${id}::uuid) as absent`;
          if (bad?.decision !== "INVALID_INPUT" || foreign?.decision !== "INVALID_INPUT" || absent?.request_id !== null || unchanged?.absent !== true) throw new Error("FUNCTION_PROBE_INVALID");
          phase = "DB_ROLLBACK_FAILED";
        } finally {
          await sql`rollback`;
        }
      } finally {
        await sql.release();
      }
    } finally {
      clearTimeout(deadline);
      await db.end({ timeout: 0 }).catch(() => undefined);
    }
    return { clientId, ok: true as const, code: "PASS", checks: {
      role: true, tlsVerified: true, rlsActive: true, restrictedFunctionOwners: true,
      directInsertDenied: true, directUpdateDenied: true, deleteDenied: true, budgetUpdateDenied: true,
      noForeignRowsVisible: true, unconfiguredDenied: true, underReservationDenied: true,
      foreignReservationDenied: true, nonexistentFinalizationDenied: true, testRowsAbsent: true, rolledBack: true,
    } };
  } catch (error) {
    console.error("BILLING_DB_VERIFICATION_FAILED", clientId, phase, billingSqlState(error));
    return { clientId, ok: false as const, code: phase };
  }
}
