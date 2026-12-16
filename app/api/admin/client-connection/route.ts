import { changeClientRuntimeState } from "@/app/_lib/admin-client-runtime-state";
import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { validNewClientId } from "@/app/_lib/client-registry-validation";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { getUsdKrwRate } from "@/app/_lib/admin-exchange-rate";
import { recordInstallationVerification } from "@/app/_lib/admin-installation-sync";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { verifyClientInstallation } from "@/app/_lib/admin-client-installation";
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const fail=(status:number,code:string)=>Response.json({ok:false,code},{status,headers});
async function readBody(request:Request):Promise<unknown>{
  if(request.headers.get("content-type")?.split(";")[0].trim().toLowerCase()!=="application/json"||!request.body)return null;
  const length=request.headers.get("content-length");if(length!==null&&(!/^\d+$/.test(length)||Number(length)>1024))return null;
  const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,text="";
  try{while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>1024){void reader.cancel().catch(()=>undefined);return null;}text+=decoder.decode(value,{stream:true});}return JSON.parse(text+decoder.decode());}catch{return null;}finally{reader.releaseLock();}
}
export async function POST(request:Request){
  try{
    const config=getSupabaseAuthConfig();if(!config)return fail(503,"AUTH_NOT_CONFIGURED");
    if(config.origin!=="http://localhost:3000"||request.headers.get("origin")!==config.origin)return fail(403,"INVALID_ORIGIN");
    const auth=await createAdminSupabaseClient(true);if(!auth)return fail(503,"AUTH_NOT_CONFIGURED");
    const session=await getAdminSession(auth);if(!session)return fail(401,"UNAUTHORIZED");
    const body=await readBody(request);if(!body||typeof body!=="object"||Array.isArray(body))return fail(400,"INVALID_REQUEST");
    const input=body as Record<string,unknown>,keys=Object.keys(input);
    const rate=input.action==="rate"&&keys.length===1;
    const verify=input.action==="verify"&&keys.length===2&&(isBudgetClient(input.clientId)||validNewClientId(input.clientId));
    const transition=(input.action==="activate"||input.action==="suspend")&&keys.length===3&&(isBudgetClient(input.clientId)||validNewClientId(input.clientId))&&typeof input.expectedStatus==="string"&&["draft","provisioning","active","suspended"].includes(input.expectedStatus);
    if(!rate&&!verify&&!transition)return fail(400,"INVALID_REQUEST");
    const {data,error}=await auth.rpc("hollobiz_client_registry_v1",{p_action:"list",p_client_id:null,p_display_name:null});
    if(error||!data||typeof data!=="object")return fail(503,"REGISTRY_UNAVAILABLE");
    if(data.ok!==true)return fail(403,"UNAUTHORIZED");
    if(!Array.isArray(data.clients))return fail(503,"REGISTRY_UNAVAILABLE");
    if(rate)return Response.json({ok:true,rate:await getUsdKrwRate()},{headers});
    const id=input.clientId;if(!isBudgetClient(id)&&!validNewClientId(id))return fail(400,"INVALID_REQUEST");
    if(transition){
      if((input.action!=="activate"&&input.action!=="suspend")||typeof input.expectedStatus!=="string")return fail(400,"INVALID_REQUEST");
      if(!data.clients.some((c:{id?:string;status?:string})=>c.id===id&&c.status===input.expectedStatus))return fail(409,"CLIENT_NOT_READY");
      const current=await getAdminSession(auth);if(!current||current.user.id!==session.user.id)return fail(401,"UNAUTHORIZED");
      const code=await changeClientRuntimeState({action:input.action,clientId:id,expectedStatus:input.expectedStatus},session.user.id);
      if(code!=="OK")return fail(code==="STATE_CHANGE_FAILED"?503:409,code);
      return Response.json({ok:true},{headers});
    }
    const statuses=isBudgetClient(id)?["provisioning","active","suspended"]:["draft","provisioning","active","suspended"];
    if(!data.clients.some((c:{id?:string;status?:string})=>c.id===id&&statuses.includes(c.status??"")))return fail(409,"CLIENT_NOT_READY");
    const runtime=isBudgetClient(id)?undefined:resolveNewClientRuntime(id);
    const verification=await verifyClientInstallation(id,session.user.id,runtime);
    const currentSession=await getAdminSession(auth);
    if(!currentSession||currentSession.user.id!==session.user.id)return fail(401,"UNAUTHORIZED");
    const saved=await recordInstallationVerification(id,session.user.id,verification,runtime);
    if(saved!=="OK")return fail(saved==="STALE_CHECK"?409:503,saved==="STALE_CHECK"?"STALE_CHECK":"SYNC_FAILED");
    return Response.json({ok:true,verification,synchronized:true},{headers});
  }catch{return fail(503,"CONNECTION_CHECK_FAILED");}
}
