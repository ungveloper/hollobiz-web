import "server-only";
import { createHmac } from "node:crypto";
import { createInstallationSyncConnection } from "@/app/_lib/client-install-sync-connection";
import type { NewClientRuntime } from "@/app/_lib/new-client-runtime";
export type { NewClientRuntime } from "@/app/_lib/new-client-runtime";

// The keyed fingerprint is server-only. Any credential, model, project, host or CA change requires a new successful check.
export function runtimeFingerprint(config:NewClientRuntime, key=process.env.SUPABASE_INSTALL_SYNC_PASSWORD) {
  if(!key||! /^[a-f0-9]{64}$/.test(key))return null;
  return createHmac("sha256",key).update(JSON.stringify(["new-client-binding-v1",config.id,config.project,config.host,config.writerPassword,config.managerPassword,config.ca,config.apiKey,config.model,config.publishableKey])).digest("hex");
}
export async function authorizeNewClientBudget(config:NewClientRuntime,actor:string) {
  try {
    const fingerprint=runtimeFingerprint(config);if(!fingerprint)return false;
    const db=createInstallationSyncConnection();
    const deadline=setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},15000);
    try {
      const sql=await db.reserve();
      try {
        await sql`begin read only`;
        try {
          await sql`set local statement_timeout='8s'`;
          const [role]=await sql<{allowed:boolean}[]>`select current_user='hollobiz_install_sync_writer' and session_user=current_user
            and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
            and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user) as allowed`;
          if(role?.allowed!==true)return false;
          const [row]=await sql<{allowed:boolean}[]>`select platform.authorize_new_client_budget_v1(${config.id},${actor}::uuid,${config.project},${config.model},${fingerprint}) as allowed`;
          return row?.allowed===true;
        } finally {await sql`rollback`;}
      } finally {await sql.release();}
    } finally {clearTimeout(deadline);await db.end({timeout:0}).catch(()=>undefined);}
  } catch {return false;}
}
