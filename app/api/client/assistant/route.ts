import { getClientAuthConfig } from "@/app/_lib/client-auth-config";
import { generateClientAssistantReply } from "@/app/_lib/client-assistant-openai";

const MAX_BODY_BYTES=32*1024;
const headers={"Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Referrer-Policy":"no-referrer"};
const fail=(status:number,code:string)=>Response.json({ok:false,code},{status,headers});
async function readBody(request:Request):Promise<unknown> {
  const length=request.headers.get("content-length");
  if(length!==null&&(!/^\d+$/.test(length)||Number(length)>MAX_BODY_BYTES))return null;
  if(!request.body)return null;
  const reader=request.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,text="";
  try{
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_BODY_BYTES){await reader.cancel().catch(()=>undefined);return null;}text+=decoder.decode(value,{stream:true});}
    return JSON.parse(text+decoder.decode()) as unknown;
  }catch{await reader.cancel().catch(()=>undefined);return null;}finally{reader.releaseLock();}
}
// Customer session only. No caller-provided role, actor, history, model or key.
export async function POST(request:Request) {
  try{
    const config=getClientAuthConfig();
    if(!config)return fail(503,"AUTH_NOT_CONFIGURED");
    if(request.headers.get("origin")!==config.origin)return fail(403,"FORBIDDEN_ORIGIN");
    if(request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json")return fail(415,"UNSUPPORTED_CONTENT_TYPE");
    const value=await readBody(request);
    if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).length!==2||!Object.hasOwn(value,"clientId")||!Object.hasOwn(value,"message"))return fail(400,"INVALID_REQUEST");
    const input=value as Record<string,unknown>;
    const result=await generateClientAssistantReply(input.clientId,input.message,request.signal);
    if(!result.ok)return fail(result.status,result.code);
    return Response.json({ok:true,clientId:result.clientId,text:result.text},{headers});
  }catch{return fail(503,"SERVICE_UNAVAILABLE");}
}
