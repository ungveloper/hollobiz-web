import "server-only";
import type { createAdminSupabaseClient } from "@/app/_lib/admin-supabase-auth";
import { validNewClientId, validClientName } from "@/app/_lib/client-registry-validation";
import { ADMIN_CLIENTS, type AdminClientOption } from "@/app/_lib/admin-assistant-preferences";
type Auth=NonNullable<Awaited<ReturnType<typeof createAdminSupabaseClient>>>;
export async function readAssistantClientOptions(auth:Auth):Promise<AdminClientOption[]|null>{
  try{
    const {data,error}=await auth.rpc("hollobiz_client_registry_v1",{p_action:"list",p_client_id:null,p_display_name:null});
    if(error||!data||data.ok!==true||!Array.isArray(data.clients))return null;
    const result:AdminClientOption[]=[];const seen=new Set<string>();
    for(const c of data.clients){
      if(!c||typeof c.id!=="string"||seen.has(c.id)||!validClientName(c.display_name)||typeof c.status!=="string")return null;
      seen.add(c.id);
      const legacy=ADMIN_CLIENTS.some(x=>x.value===c.id);
      if(!legacy&&!validNewClientId(c.id))return null;
      if(c.status==="active"||(legacy&&c.status==="provisioning"))result.push({value:c.id,label:c.display_name});
    }
    return result;
  }catch{return null;}
}
