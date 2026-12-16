import "server-only";
import { createClientBillingConnection } from "@/app/_lib/client-billing-db";
import { getClientOpenAIConfig, getClientSupabaseConfig } from "@/app/_lib/client-infrastructure";
import { estimateAdminRequestReservation } from "@/app/_lib/openai-pricing";
import { manageBudget } from "@/app/_lib/admin-budget-management";
import { createNewClientRuntimeConnection, resolveNewClientRuntime, type NewClientRuntime } from "@/app/_lib/new-client-runtime";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import type { AdminClientId } from "@/app/_lib/admin-assistant-preferences";

async function inspectDatabase(id: string, connect: () => ReturnType<typeof createClientBillingConnection>, inspector: string) {
  let billing=false, knowledge=false;
  try {
    const db=connect();
    const deadline=setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},20000);
    try {
      const sql=await db.reserve();
      try {
        await sql`begin read only`;
        try {
          await sql`set local statement_timeout = '8s'`;
          await sql`set local lock_timeout = '3s'`;
          const writer=`${id}_billing_writer`, executor=`${id}_billing_executor`;
          const [r]=await sql<{allowed:boolean}[]>`select current_user::text=${writer} and session_user::text=${writer}
            and row_security_active('ai_billing.requests') and row_security_active('ai_billing.monthly_budgets')
            and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
            and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user)
            and not has_schema_privilege(current_user,'ai_billing','CREATE')
            and has_table_privilege(current_user,'ai_billing.requests','SELECT') and has_table_privilege(current_user,'ai_billing.monthly_budgets','SELECT')
            and not has_table_privilege(current_user,'ai_billing.requests','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            and not has_any_column_privilege(current_user,'ai_billing.requests','INSERT,UPDATE,REFERENCES')
            and not has_table_privilege(current_user,'ai_billing.monthly_budgets','INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
            and not has_any_column_privilege(current_user,'ai_billing.monthly_budgets','INSERT,UPDATE,REFERENCES')
            and (select count(*)=2 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid in (to_regprocedure('ai_billing.reserve_request(uuid,text,uuid,text,text,bigint)'),to_regprocedure('ai_billing.finalize_request(uuid,text,text,text,text,text,text,bigint,bigint,bigint,bigint,text,jsonb,text)')) and p.prosecdef and r.rolname=${executor} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and has_function_privilege(a.oid,p.oid,'EXECUTE')))
            and not exists(select 1 from ai_billing.requests where client_id<>${id}) and not exists(select 1 from ai_billing.monthly_budgets where client_id<>${id}) as allowed`;
          billing=r?.allowed===true;
          if (billing) {
            const [access]=await sql<{allowed:boolean}[]>`select exists(select 1 from pg_proc p join pg_roles r on r.oid=p.proowner where p.oid=to_regprocedure('ai_billing.inspect_installation_v1()') and p.prosecdef and p.provolatile='s' and r.rolname=${inspector} and not (r.rolcanlogin or r.rolsuper or r.rolcreatedb or r.rolcreaterole or r.rolinherit or r.rolreplication or r.rolbypassrls) and has_function_privilege(current_user,p.oid,'EXECUTE') and not exists(select 1 from pg_roles a where a.rolname in ('anon','authenticated','service_role') and has_function_privilege(a.oid,p.oid,'EXECUTE'))) as allowed`;
            if (access?.allowed) {
              const [check]=await sql<{result: {identity?:boolean;tables?:boolean;isolated?:boolean}}[]>`select ai_billing.inspect_installation_v1() as result`;
              knowledge=check?.result?.identity===true && check.result.tables===true && check.result.isolated===true;
            }
          }
        } finally { await sql`rollback`; }
      } finally { await sql.release(); }
    } finally {clearTimeout(deadline);await db.end({timeout:0}).catch(()=>undefined);}
    return {billing,knowledge};
  } catch {return {billing:false,knowledge:false};}
}
export async function verifyModelMetadata(id: AdminClientId) {
  const ai=getClientOpenAIConfig(id);
  if (!ai || estimateAdminRequestReservation(ai.model)===null) return false;
  try {
    const r=await fetch(`https://api.openai.com/v1/models/${encodeURIComponent(ai.model)}`,{headers:{Authorization:`Bearer ${ai.apiKey}`,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
    if (!r.ok) return false;
    const model=await r.json();return model?.object==="model"&&model.id===ai.model;
  } catch {return false;}
}
export async function verifyClientInstallation(id: string, actor: string, runtime?: NewClientRuntime | null) {
  if (!isBudgetClient(id)) return verifyNewInstallation(id, runtime === undefined ? resolveNewClientRuntime(id) : runtime);
  const [db,manager,model]=await Promise.all([
    inspectDatabase(id,()=>createClientBillingConnection(id),`${id}_install_inspector`),
    manageBudget({action:"read",clientId:id},actor).then(x=>x.code==="OK").catch(()=>false),
    verifyModelMetadata(id),
  ]);
  return {clientId:id, billing:db.billing,knowledge:db.knowledge,budgetManager:manager,model,supabaseConfigured:!!getClientSupabaseConfig(id),checkedAt:new Date().toISOString()};
}

// New customers: inspect the two restricted roles without writing budgets or requesting AI generation.
async function inspectNewManager(config: NewClientRuntime) {
  try {
    const db=createNewClientRuntimeConnection(config,"manager");
    const deadline=setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},20000);
    try {
      const sql=await db.reserve();
      try {
        await sql`begin read only`;
        try {
          await sql`set local statement_timeout='8s'`;
          const clientId=config.id, role=`${clientId}_budget_manager`, owner=`${clientId}_budget_executor`, writer=`${clientId}_billing_writer`;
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
          return check?.allowed===true;
        } finally {await sql`rollback`;}
      } finally {await sql.release();}
    } finally {clearTimeout(deadline);await db.end({timeout:0}).catch(()=>undefined);}
  } catch {return false;}
}
async function verifyNewInstallation(id: string, config: NewClientRuntime | null) {
  const result={clientId:id,billing:false,knowledge:false,budgetManager:false,model:false,supabaseConfigured:!!config,checkedAt:""};
  if (config) {
    const db=await inspectDatabase(id,()=>createNewClientRuntimeConnection(config,"writer"),`${id}_install_inspect`);
    result.billing=db.billing;result.knowledge=db.knowledge;
    // Never contact OpenAI before confirming the selected project's identity and isolation.
    if (db.billing&&db.knowledge) {
      result.budgetManager=await inspectNewManager(config);
      if (result.budgetManager) {
        try {
          const r=await fetch(`https://api.openai.com/v1/models/${encodeURIComponent(config.model)}`,{method:"GET",headers:{Authorization:`Bearer ${config.apiKey}`,Accept:"application/json"},cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)});
          if(r.ok){const model=await r.json();result.model=model?.object==="model"&&model.id===config.model;}
        } catch { /* sanitized failure */ }
      }
    }
  }
  result.checkedAt=new Date().toISOString();return result;
}
