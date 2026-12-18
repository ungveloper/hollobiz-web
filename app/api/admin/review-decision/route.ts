import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { decideAdminReview } from "@/app/_lib/admin-review-decision";
import { parseReviewDecisionRequest } from "@/app/_lib/review-queue-contract";

const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"};
const fail=(status:number,code:string)=>Response.json({ok:false,code},{status,headers});
const MAX_BYTES=4096;
async function body(request:Request):Promise<{ok:true;value:unknown}|{ok:false;status:number}> {
  const declared=request.headers.get("content-length");
  if(declared!==null&&Number(declared)>MAX_BYTES)return {ok:false,status:413};
  if(!request.body)return {ok:false,status:400};
  const reader=request.body.getReader(), decoder=new TextDecoder("utf-8",{fatal:true});let bytes=0,text="";
  try{
    while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>MAX_BYTES){await reader.cancel().catch(()=>undefined);return {ok:false,status:413};}text+=decoder.decode(value,{stream:true});}
    text+=decoder.decode();return {ok:true,value:JSON.parse(text) as unknown};
  }catch{await reader.cancel().catch(()=>undefined);return {ok:false,status:400};}finally{reader.releaseLock();}
}
// STEP 06D-1: same-origin POST by platform root only. Actor comes from the session, never the body.
export async function POST(request:Request) {
  try{
    const config=getSupabaseAuthConfig();
    if(!config)return fail(503,"AUTH_NOT_CONFIGURED");
    if(request.headers.get("origin")!==config.origin||new URL(request.url).search)return fail(403,"INVALID_ORIGIN");
    if(request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")return fail(415,"UNSUPPORTED_CONTENT_TYPE");
    const client=await createAdminSupabaseClient(true);
    if(!client)return fail(503,"AUTH_NOT_CONFIGURED");
    const session=await getAdminSession(client);
    if(!session)return fail(401,"UNAUTHORIZED");
    const raw=await body(request);
    if(!raw.ok)return fail(raw.status,raw.status===413?"BODY_TOO_LARGE":"INVALID_JSON");
    const input=parseReviewDecisionRequest(raw.value);
    if(!input)return fail(400,"INVALID_REQUEST");
    const result=await decideAdminReview(input,session.user.id,async()=> (await getAdminSession(client))?.user.id===session.user.id,request.signal);
    return result.ok?Response.json(result,{headers}):fail(result.status,result.code);
  }catch{return fail(503,"REVIEW_DECISION_UNAVAILABLE");}
}
