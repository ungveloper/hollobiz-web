import "server-only";
import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";

// Shared same-origin JSON POST handling for root review routes (06D-1 decision, 06D-2 approval, 06E-1 history reads, 06E-2 knowledge versions and restore).
// Actor comes from the session only, never from the body.
export const reviewWriteHeaders={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
export const reviewWriteFail=(status:number,code:string)=>Response.json({ok:false,code},{status,headers:reviewWriteHeaders});
async function body(request:Request,maxBytes:number):Promise<{ok:true;value:unknown}|{ok:false;status:number}> {
  const declared=request.headers.get("content-length");
  if(declared!==null&&Number(declared)>maxBytes)return {ok:false,status:413};
  if(!request.body)return {ok:false,status:400};
  const reader=request.body.getReader(), decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,text="";
  try{
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>maxBytes){await reader.cancel().catch(()=>undefined);return {ok:false,status:413};}text+=decoder.decode(value,{stream:true});}
    text+=decoder.decode();return {ok:true,value:JSON.parse(text) as unknown};
  }catch{await reader.cancel().catch(()=>undefined);return {ok:false,status:400};}finally{reader.releaseLock();}
}
type Outcome={ok:true}|{ok:false;status:number;code:string};
export async function handleReviewWrite<T>(request:Request,maxBytes:number,unavailable:string,parse:(v:unknown)=>T|null,
  run:(input:T,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal)=>Promise<Outcome>) {
  try{
    const config=getSupabaseAuthConfig();
    if(!config)return reviewWriteFail(503,"AUTH_NOT_CONFIGURED");
    if(request.headers.get("origin")!==config.origin||new URL(request.url).search)return reviewWriteFail(403,"INVALID_ORIGIN");
    if(request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")return reviewWriteFail(415,"UNSUPPORTED_CONTENT_TYPE");
    const client=await createAdminSupabaseClient(true);
    if(!client)return reviewWriteFail(503,"AUTH_NOT_CONFIGURED");
    const session=await getAdminSession(client);
    if(!session)return reviewWriteFail(401,"UNAUTHORIZED");
    const raw=await body(request,maxBytes);
    if(!raw.ok)return reviewWriteFail(raw.status,raw.status===413?"BODY_TOO_LARGE":"INVALID_JSON");
    const input=parse(raw.value);
    if(!input)return reviewWriteFail(400,"INVALID_REQUEST");
    const result=await run(input,session.user.id,async()=> (await getAdminSession(client))?.user.id===session.user.id,request.signal);
    if(result.ok)return Response.json(result,{headers:reviewWriteHeaders});
    const {ok,status,...rest}=result;
    return Response.json({ok,...rest},{status,headers:reviewWriteHeaders});
  }catch{return reviewWriteFail(503,unavailable);}
}
