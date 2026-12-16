import "server-only";
import { createBudgetManagerConnection } from "@/app/_lib/client-budget-connection";
import { readAdminMonthlyBudget } from "@/app/_lib/admin-monthly-budget";
import { isBudgetClient, type BudgetAction } from "@/app/_lib/client-budget-input";
import { createNewClientRuntimeConnection, type NewClientRuntime } from "@/app/_lib/new-client-runtime";

export async function manageBudget(input: BudgetAction, actor: string, config?: NewClientRuntime) {
  const clientId = input.clientId;
  if (config ? config.id!==clientId || isBudgetClient(clientId) : !isBudgetClient(clientId)) throw Error("DB_CONFIG_INVALID");
  const budget = await readAdminMonthlyBudget(clientId,config);
  if (!budget.ok) throw new Error("BUDGET_READ_FAILED");
  const db = config ? createNewClientRuntimeConnection(config,"manager") : isBudgetClient(clientId) ? createBudgetManagerConnection(clientId) : (()=>{throw Error("DB_CONFIG_INVALID")})();
  const deadline = setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},25000);
  try {
    const sql = await db.reserve();
    try {
      await sql`begin isolation level read committed`;
      try {
        await sql`set local statement_timeout = '10s'`;
        await sql`set local lock_timeout = '3s'`;
        const role = `${clientId}_budget_manager`, owner = `${clientId}_budget_executor`, writer = `${clientId}_billing_writer`;
        const [check] = await sql<{allowed:boolean}[]>`
          select current_user::text=${role} and session_user::text=${role}
          and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
          and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user)
          and not has_schema_privilege(current_user,'ai_billing','CREATE')
          and not has_table_privilege(current_user,'ai_billing.monthly_budgets','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          and not has_any_column_privilege(current_user,'ai_billing.monthly_budgets','SELECT,INSERT,UPDATE,REFERENCES')
          and not has_table_privilege(current_user,'ai_billing.requests','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          and not has_any_column_privilege(current_user,'ai_billing.requests','SELECT,INSERT,UPDATE,REFERENCES')
          and not has_table_privilege(current_user,'ai_billing.budget_change_events','SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
          and not has_any_column_privilege(current_user,'ai_billing.budget_change_events','SELECT,INSERT,UPDATE,REFERENCES')
          and not has_function_privilege(current_user,'ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)','EXECUTE')
          and not has_function_privilege(current_user,'ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)','EXECUTE')
          and exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_billing.set_monthly_budget(text,date,bigint,bigint,uuid)') and p.prosecdef and r.rolname=${owner} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not has_function_privilege(${writer},p.oid,'EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and has_function_privilege(a.oid,p.oid,'EXECUTE'))) as allowed`;
        if (check?.allowed !== true) throw new Error("BUDGET_MANAGER_ROLE_INVALID");
        if (input.action === "read") { await sql`rollback`; return { code:"OK", budget }; }
        const verify = input.action === "verify";
        const month = input.action === "save" ? input.monthStart : budget.monthStart;
        const expected = input.action === "save" ? input.expectedNano : budget.limitNanoUsd;
        const limit = input.action === "save" ? input.limitNano : budget.limitNanoUsd === "0" ? "10000000" : "0";
        const [row] = await sql<{code:string}[]>`select ai_billing.set_monthly_budget(${clientId},${month}::text::date,${expected}::text::bigint,${limit}::text::bigint,${actor}::uuid) as code`;
        if (!row || !["OK","STALE_BUDGET","MONTH_CHANGED"].includes(row.code)) throw new Error("BUDGET_SAVE_FAILED");
        if (verify || row.code !== "OK") await sql`rollback`;
        else await sql`commit`;
        if (row.code !== "OK") return { code:row.code, budget };
        if (verify) return { code:"OK", budget, verifiedRollback:true };
        // Do not retry a committed write. A failed readback requires manual refresh.
        const after = await readAdminMonthlyBudget(clientId,config);
        return { code:"OK", budget:after.ok ? after : null };
      } catch (error) { await sql`rollback`.catch(()=>undefined); throw error; }
    } finally { await sql.release(); }
  } finally {clearTimeout(deadline); await db.end({timeout:0}).catch(()=>undefined);}
}
