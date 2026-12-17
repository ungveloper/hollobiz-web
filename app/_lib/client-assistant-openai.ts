import "server-only";
import { withAuthorizedClientAnswerContext, sameClientAnswerBinding, type AuthorizedClientAnswerContext, type ClientAnswerBinding } from "@/app/_lib/client-approved-answer-access";
import { resolveLegacyBillingBinding, type LegacyBillingBinding } from "@/app/_lib/client-billing-db";
import { startAdminBillingRequest, type BillingRequest, type BillingOutcome } from "@/app/_lib/admin-billing-ledger";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { getClientOpenAIConfig } from "@/app/_lib/client-infrastructure";
import { resolveNewClientRuntime, type NewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS, estimateAdminRequestReservation } from "@/app/_lib/openai-pricing";
import { APPROVED_ANSWER_INSTRUCTIONS, APPROVED_ANSWER_OUTPUT_INSTRUCTIONS, APPROVED_ANSWER_OUTPUT_SCHEMA, renderVerifiedAnswer } from "@/app/_lib/approved-answer-context";

type Failure={ok:false;status:number;code:string};
type Payment={apiKey:string;model:string;runtime:NewClientRuntime|null;legacy:LegacyBillingBinding|null};
type Admission={ok:true;context:AuthorizedClientAnswerContext;binding:ClientAnswerBinding;payment:Payment;billing:BillingRequest};
const fail=(status:number,code:string):Failure=>({ok:false,status,code});
const denied=()=>fail(409,"ANSWER_CONTEXT_CHANGED");
const aborted=()=>fail(408,"REQUEST_ABORTED");
const normalizeFailure=(r:{ok:false;code:string}):Failure=>"status" in r&&typeof r.status==="number"?fail(r.status,r.code):fail(r.code==="INVALID_REQUEST"?400:r.code==="ACCESS_DENIED"?403:r.code==="REQUEST_ABORTED"?408:503,r.code);
const instructions=APPROVED_ANSWER_INSTRUCTIONS.replace("Hollobiz administrator interface","Hollobiz customer interface")+"\nYou are answering an authenticated customer user, not a platform administrator. No administrative actions or learning writes are available.\n"+APPROVED_ANSWER_OUTPUT_INSTRUCTIONS;
const format={format:{type:"json_schema",name:"approved_answer",strict:true,schema:APPROVED_ANSWER_OUTPUT_SCHEMA}} as const;
const MAX_PROVIDER_BYTES=512*1024;

// Customer generation must not share a key with another configured tenant or generic slot.
// Legacy admin development configuration remains unchanged.
function isolatedProviderKey(id:string,key:string) {
  const own=`OPENAI_API_KEY_${id.toUpperCase()}`;
  return process.env[own]?.trim()===key&&!Object.entries(process.env).some(([name,value])=>name!==own&&(name.startsWith("OPENAI_API_KEY")||name.startsWith("NEXT_PUBLIC_OPENAI_API_KEY"))&&value?.trim()===key);
}

// All credentials are derived on the server from the same selected, authorized tenant.
function paymentFor(id:string,binding:ClientAnswerBinding):Payment|null {
  if(isBudgetClient(id)){
    const config=getClientOpenAIConfig(id),legacy=resolveLegacyBillingBinding(id);
    if(!config||!isolatedProviderKey(id,config.apiKey)||binding.project!==null||binding.model!==null||binding.fingerprint!==null||legacy.id!==id||legacy.project!==binding.reader.project||legacy.host!==binding.reader.host||legacy.ca!==binding.reader.ca||legacy.password===binding.reader.password)return null;
    return {...config,runtime:null,legacy};
  }
  const runtime=resolveNewClientRuntime(id);
  if(!runtime||!isolatedProviderKey(id,runtime.apiKey)||runtime.id!==id||runtime.project!==binding.reader.project||runtime.host!==binding.reader.host||runtime.ca!==binding.reader.ca||runtime.project!==binding.project||runtime.model!==binding.model||!binding.fingerprint||runtimeFingerprint(runtime)!==binding.fingerprint||runtime.writerPassword===binding.reader.password)return null;
  return {apiKey:runtime.apiKey,model:runtime.model,runtime,legacy:null};
}
function samePayment(a:Payment,b:Payment|null) {
  if(!b||a.apiKey!==b.apiKey||a.model!==b.model)return false;
  if(a.legacy&&b.legacy){const x=a.legacy,y=b.legacy;return x.id===y.id&&x.project===y.project&&x.host===y.host&&x.username===y.username&&x.password===y.password&&x.ca===y.ca;}
  if(a.runtime&&b.runtime){const x=a.runtime,y=b.runtime;return x.id===y.id&&x.project===y.project&&x.host===y.host&&x.ca===y.ca&&x.writerPassword===y.writerPassword&&x.managerPassword===y.managerPassword&&x.publishableKey===y.publishableKey&&x.apiKey===y.apiKey&&x.model===y.model;}
  return false;
}
async function admit(clientId:unknown,message:unknown,signal:AbortSignal):Promise<Admission|Failure> {
  const result=await withAuthorizedClientAnswerContext<Admission|Failure>(clientId,message,signal,async(context,binding)=>{
    const payment=paymentFor(context.clientId,binding);
    if(!payment)return fail(503,"CLIENT_NOT_CONFIGURED");
    if(estimateAdminRequestReservation(payment.model)===null)return fail(503,"BUDGET_MODEL_UNSUPPORTED");
    if(signal.aborted)return aborted();
    // The actual customer actor is reserved under the same central runtime lock.
    // The legacy connection is captured now, so settlement cannot drift to a different DB.
    const start=await startAdminBillingRequest(context.clientId,context.actorId,"json",payment.model,payment.runtime??undefined,payment.legacy??undefined);
    if(!start.ok)return fail(start.code==="BUDGET_UNCONFIGURED"||start.code==="BUDGET_EXCEEDED"?402:start.code==="BUDGET_UNRESOLVED"?409:503,start.code);
    return {ok:true,context,binding,payment,billing:start.billing};
  });
  // An uncertain central commit or aborted admission never sends a provider request.
  // If a reservation was already committed, preserve it for reconciliation.
  return result.ok?result:normalizeFailure(result);
}
async function recheck(admission:Admission,message:unknown,signal:AbortSignal):Promise<Failure|null> {
  const original=admission.context;
  const result=await withAuthorizedClientAnswerContext<{ok:true}|Failure>(original.clientId,message,signal,async(context,binding)=>{
    if(context.clientId!==original.clientId||context.actorId!==original.actorId||context.role!==original.role||context.answerInput!==original.answerInput||!sameClientAnswerBinding(admission.binding,binding)||!samePayment(admission.payment,paymentFor(context.clientId,binding)))return denied();
    return {ok:true};
  });
  return result.ok?(signal.aborted?aborted():null):normalizeFailure(result);
}
const record=(v:unknown):Record<string,unknown>|null=>!!v&&typeof v==="object"&&!Array.isArray(v)?v as Record<string,unknown>:null;
function terminalOutcome(provider:Record<string,unknown>|null):BillingOutcome {
  switch(provider?.status){
    case "completed":return {status:"completed",reason:"PROVIDER_USAGE_MISSING",provider};
    case "failed":return {status:"failed",reason:"PROVIDER_FAILED",provider};
    case "incomplete":return {status:"failed",reason:"PROVIDER_INCOMPLETE",provider};
    case "cancelled":return {status:"cancelled",reason:"PROVIDER_CANCELLED",provider};
    default:return {status:"unknown",reason:"PROVIDER_TERMINAL_STATUS_MISSING",provider};
  }
}
function outputText(provider:Record<string,unknown>):string|null {
  if(!Array.isArray(provider.output))return null;
  let text:string|null=null;
  for(const item of provider.output){
    const message=record(item);
    if(message?.type==="reasoning")continue;
    if(message?.type!=="message"||message.role!=="assistant"||!Array.isArray(message.content)||message.content.length!==1||text!==null)return null;
    const part=record(message.content[0]);
    if(part?.type!=="output_text"||typeof part.text!=="string")return null;
    text=part.text;
  }
  return text;
}
async function readProvider(response:Response):Promise<Record<string,unknown>|null> {
  if(!response.body||response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json"){
    await response.body?.cancel().catch(()=>undefined);return null;
  }
  const reader=response.body.getReader(),decoder=new TextDecoder("utf-8",{fatal:true});
  let size=0,text="";
  try{
    while(true){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>MAX_PROVIDER_BYTES){await reader.cancel().catch(()=>undefined);return null;}text+=decoder.decode(value,{stream:true});}
    return record(JSON.parse(text+decoder.decode()));
  }catch{await reader.cancel().catch(()=>undefined);return null;}finally{reader.releaseLock();}
}

// One current question, one reserved provider call. No history, root permission,
// classifier, learning writer, conversation token, tool, or automatic retry.
export async function generateClientAssistantReply(clientId:unknown,message:unknown,signal:AbortSignal):Promise<Failure|{ok:true;clientId:string;text:string}> {
  const admission=await admit(clientId,message,signal);
  if(!admission.ok)return admission;
  const {billing,context,payment}=admission;
  let settlement:Promise<boolean>|undefined;
  const settle=(outcome:BillingOutcome)=>settlement??=(billing.finish(outcome).catch(()=>false));
  const settledFailure=async(outcome:BillingOutcome,failure:Failure)=>await settle(outcome)?failure:fail(503,"BILLING_FINISH_FAILED");
  const timeout=AbortSignal.timeout(60_000);
  let outcome:BillingOutcome={status:"cancelled",reason:"REQUEST_NOT_SENT"};
  try{
    // Recheck after the committed reservation, before sending any customer data.
    const beforeSend=await recheck(admission,message,signal);
    if(beforeSend||signal.aborted||timeout.aborted)return await settledFailure(outcome,beforeSend??(signal.aborted?aborted():fail(504,"AI_TIMEOUT")));
    outcome={status:"unknown",reason:"PROVIDER_RESULT_UNKNOWN"};
    const response=await fetch("https://api.openai.com/v1/responses",{
      method:"POST",headers:{Authorization:`Bearer ${payment.apiKey}`,"Content-Type":"application/json"},
      body:JSON.stringify({model:payment.model,instructions,text:format,input:context.answerInput,max_output_tokens:ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS,service_tier:"default",store:false}),
      cache:"no-store",redirect:"error",signal:AbortSignal.any([signal,timeout]),
    });
    if(!response.ok){await response.body?.cancel().catch(()=>undefined);return await settledFailure({status:"failed",reason:"PROVIDER_HTTP_ERROR"},fail(response.status===429?429:502,response.status===429?"AI_RATE_LIMITED":"AI_PROVIDER_ERROR"));}
    const provider=await readProvider(response);
    outcome=terminalOutcome(provider);
    // Settle even if authorization has been revoked or the provider output is invalid.
    if(!await settle(outcome))return fail(503,"BILLING_FINISH_FAILED");
    if(signal.aborted)return aborted();
    if(timeout.aborted)return fail(504,"AI_TIMEOUT");
    if(!provider||provider.status!=="completed"||provider.model!==payment.model)return fail(502,"AI_INCOMPLETE_RESPONSE");
    const raw=outputText(provider),text=raw===null?null:renderVerifiedAnswer(raw,context.answerInput);
    if(text===null)return fail(502,"ANSWER_EVIDENCE_INVALID");
    const beforeDelivery=await recheck(admission,message,signal);
    if(beforeDelivery)return beforeDelivery;
    if(signal.aborted)return aborted();
    if(timeout.aborted)return fail(504,"AI_TIMEOUT");
    return {ok:true,clientId:context.clientId,text};
  }catch{
    return await settledFailure(outcome,signal.aborted?aborted():timeout.aborted?fail(504,"AI_TIMEOUT"):fail(502,"AI_PROVIDER_ERROR"));
  }
}
