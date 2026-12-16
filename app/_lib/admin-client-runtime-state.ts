import "server-only";
import { createInstallationSyncConnection } from "@/app/_lib/client-install-sync-connection";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { validNewClientId } from "@/app/_lib/client-registry-validation";
import { resolveNewClientRuntime, type NewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { getClientOpenAIConfig, getClientSupabaseConfig } from "@/app/_lib/client-infrastructure";
import { startAdminBillingRequest, type BillingRequest } from "@/app/_lib/admin-billing-ledger";

type Sql = Awaited<ReturnType<ReturnType<typeof createInstallationSyncConnection>["reserve"]>>;
type Failure = {ok:false;status:number;code:string};
const fail=(status:number,code:string):Failure=>({ok:false,status,code});
export type RuntimeStateAction = {action:"activate"|"suspend";clientId:string;expectedStatus:string};

// A central transaction serializes admission, installation checks, and status changes.
// It is never kept open during provider generation or settlement.
export async function withRuntimeLock<T>(id:string,work:(sql:Sql)=>Promise<T>):Promise<T> {
  const db=createInstallationSyncConnection();
  const deadline=setTimeout(()=>{void db.end({timeout:0}).catch(()=>undefined)},45000);
  try {
    const sql=await db.reserve();
    try {
      await sql`begin isolation level read committed`;
      try {
        await sql`set local statement_timeout='8s'`;
        await sql`set local lock_timeout='3s'`;
        await sql`set local idle_in_transaction_session_timeout='35s'`;
        const [role]=await sql<{allowed:boolean}[]>`select current_user='hollobiz_install_sync_writer' and session_user=current_user
          and exists(select 1 from pg_roles where rolname=current_user and rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication or rolbypassrls))
          and not exists(select 1 from pg_auth_members m join pg_roles r on r.oid=m.member where r.rolname=current_user) as allowed`;
        if(role?.allowed!==true)throw Error("SYNC_ROLE_INVALID");
        await sql`select pg_advisory_xact_lock(hashtextextended('platform:client-runtime:v1:' || ${id}::text,0))`;
        const result=await work(sql);
        await sql`commit`;
        return result;
      }catch(error){await sql`rollback`.catch(()=>undefined);throw error;}
    }finally{await sql.release();}
  }finally{clearTimeout(deadline);await db.end({timeout:0}).catch(()=>undefined);}
}
async function state(sql:Sql,id:string,actor:string) {
  const [row]=await sql<{status:string|null}[]>`select platform.client_runtime_state_v1(${id},${actor}::uuid) as status`;
  return row?.status??null;
}
export async function changeClientRuntimeState(input:RuntimeStateAction,actor:string) {
  const id=input.clientId;
  if(!isBudgetClient(id)&&!validNewClientId(id))return "INVALID_INPUT";
  try{return await withRuntimeLock(id,async sql=>{
    const current=await state(sql,id,actor);
    if(!current||current!==input.expectedStatus)return "CLIENT_NOT_READY";
    const activating=input.action==="activate";
    const runtime=activating&&!isBudgetClient(id)?resolveNewClientRuntime(id):null;
    const fingerprint=runtime?runtimeFingerprint(runtime):null;
    if(activating&&(isBudgetClient(id)?!getClientOpenAIConfig(id)||!getClientSupabaseConfig(id):!runtime||!fingerprint))return "CONNECTION_REVERIFY_REQUIRED";
    const [row]=await sql<{code:string}[]>`select platform.set_client_runtime_status_v1(${id},${actor}::uuid,${input.expectedStatus},${activating?"active":"suspended"},${runtime?.project??null},${runtime?.model??null},${fingerprint}) as code`;
    return row?.code==="OK"?"OK":row?.code==="CONNECTION_REVERIFY_REQUIRED"?row.code:"CLIENT_NOT_READY";
  });}catch{return "STATE_CHANGE_FAILED";}
}

// The authorization boundary is the committed reservation under the central lock.
// Suspension after this point does not cancel an admitted request or its settlement.
// An uncertain central commit never starts generation; the tenant reservation stays held.
export async function admitAdminAssistant(id:string,actor:string,mode:"json"|"stream",signal:AbortSignal,beforeReserve?:(config:{apiKey:string;model:string},runtime:NewClientRuntime|null)=>Promise<Failure|null>):Promise<Failure|{ok:true;config:{apiKey:string;model:string};billing:BillingRequest}> {
  if(!isBudgetClient(id)&&!validNewClientId(id))return fail(400,"INVALID_REQUEST");
  if(signal.aborted)return fail(408,"REQUEST_ABORTED");
  try{return await withRuntimeLock(id,async(sql)=>{
    const current=await state(sql,id,actor);
    const legacy=isBudgetClient(id);
    if(current!=="active"&&!(legacy&&current==="provisioning"))return fail(current?409:400,current?"CLIENT_NOT_READY":"INVALID_REQUEST");
    const runtime=legacy?null:resolveNewClientRuntime(id);
    const config=legacy?getClientOpenAIConfig(id):runtime;
    if(!config)return fail(503,"CLIENT_NOT_CONFIGURED");
    if(!legacy){
      const fingerprint=runtime&&runtimeFingerprint(runtime);
      if(!runtime||!fingerprint)return fail(409,"CONNECTION_REVERIFY_REQUIRED");
      const [bound]=await sql<{allowed:boolean}[]>`select platform.authorize_new_client_budget_v1(${id},${actor}::uuid,${runtime.project},${runtime.model},${fingerprint}) as allowed`;
      if(bound?.allowed!==true)return fail(409,"CONNECTION_REVERIFY_REQUIRED");
    }
    if(beforeReserve){const denied=await beforeReserve(config,runtime);if(denied)return denied;}
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    const start=await startAdminBillingRequest(id,actor,mode,config.model,runtime??undefined);
    if(!start.ok){const code=start.code;return fail(code==="BUDGET_UNCONFIGURED"||code==="BUDGET_EXCEEDED"?402:code==="BUDGET_UNRESOLVED"?409:503,code);}
    return {ok:true as const,config:{apiKey:config.apiKey,model:config.model},billing:start.billing};
  });}catch{return fail(503,"SERVICE_UNAVAILABLE");}
}
