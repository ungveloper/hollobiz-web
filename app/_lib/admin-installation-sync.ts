import "server-only";
import { createInstallationSyncConnection } from "@/app/_lib/client-install-sync-connection";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { validNewClientId } from "@/app/_lib/client-registry-validation";
import { runtimeFingerprint, type NewClientRuntime } from "@/app/_lib/new-client-binding";
import type { InstallationVerification } from "@/app/_lib/client-installation-status";

export async function recordInstallationVerification(id:string, actor:string, v:InstallationVerification, config?:NewClientRuntime|null) {
  if((!isBudgetClient(id)&&!validNewClientId(id))||v.clientId!==id||!actor||!Number.isFinite(Date.parse(v.checkedAt))||
    [v.billing,v.knowledge,v.budgetManager,v.model,v.supabaseConfigured].some(x=>typeof x!=="boolean")||(!v.billing&&v.knowledge)) return "SYNC_FAILED";
  try {
    const complete = v.billing&&v.knowledge&&v.budgetManager&&v.model&&v.supabaseConfigured;
    const bind = !isBudgetClient(id)&&complete;
    if(bind&&(!config||config.id!==id))return "SYNC_FAILED";
    const fingerprint = bind&&config ? runtimeFingerprint(config) : null;
    if(bind&&!fingerprint)return "SYNC_FAILED";
    const db=createInstallationSyncConnection();
    const deadline=setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},15000);
    try {
      const sql=await db.reserve();
      try {
        await sql`begin`;
        try {
          await sql`set local statement_timeout='8s'`;
          await sql`set local lock_timeout='3s'`;
          const [role]=await sql<{allowed:boolean}[]>`select current_user='hollobiz_install_sync_writer' and session_user=current_user
            and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
            and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user) as allowed`;
          if(role?.allowed!==true)throw Error("SYNC_ROLE_INVALID");
          const [result]=bind&&config ? await sql<{code:string}[]>`select platform.bind_new_client_check_v1(${id},${actor}::uuid,${v.checkedAt}::timestamptz,${config.project},${config.model},${fingerprint}) as code` : await sql<{code:string}[]>`select platform.record_installation_check_v1(${id},${actor}::uuid,${v.checkedAt}::timestamptz,${v.billing},${v.knowledge},${v.budgetManager},${v.model},${v.supabaseConfigured}) as code`;
          if(result?.code!=="OK") {await sql`rollback`;return result?.code==="STALE_CHECK"?"STALE_CHECK":"SYNC_FAILED";}
          await sql`commit`;return "OK";
        } catch {await sql`rollback`.catch(()=>undefined);return "SYNC_FAILED";}
      } finally {await sql.release();}
    } finally {clearTimeout(deadline);await db.end({timeout:0}).catch(()=>undefined);}
  } catch {return "SYNC_FAILED";}
}
