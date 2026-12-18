import "server-only";
import { withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { getClientSupabaseConfig } from "@/app/_lib/client-infrastructure";
import { readConversationReviewHistory, readConversationReviewHistoryDetail, resolveConversationWriter, sameConversationWriter, type ConversationWriter } from "@/app/_lib/client-conversation-writer";
import { validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";
import { parseReviewHistoryDetailRequest, parseReviewHistoryRequest } from "@/app/_lib/review-queue-contract";

type Failure={ok:false;status:number;code:string};
const fail=(status:number,code:string):Failure=>({ok:false,status,code});
// STEP 06E-1: same release rules as the queue and detail reads (06B). Platform root, central runtime lock, runtime gate and
// writer identity are checked before the tenant read and again before anything is released.
export async function withReviewRead<T>(id:string,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal,unavailable:string,read:(writer:ConversationWriter)=>Promise<T>):Promise<Failure|{ok:true;value:T}> {
  if(signal.aborted)return fail(408,"REQUEST_ABORTED");
  try{
    if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
    let used:ConversationWriter|undefined;
    const result=await withRuntimeLock(id,async sql=>{
      const gate=async(writer:ConversationWriter)=>{
        const rows=await sql<{status:string|null}[]>`select platform.client_runtime_state_v1(${id},${actor}::uuid) as status`;
        const legacy=isBudgetClient(id), status=rows.length===1?rows[0].status:null;
        if(status!=="active"&&!(legacy&&status==="provisioning"))return null;
        if(writer.id!==id)return null;
        if(legacy){
          const config=getClientSupabaseConfig(id);
          return config?.url===`https://${writer.project}.supabase.co`?"legacy":null;
        }
        const runtime=resolveNewClientRuntime(id), fingerprint=runtime&&runtimeFingerprint(runtime);
        if(!runtime||!fingerprint||runtime.id!==id||runtime.project!==writer.project||runtime.host!==writer.host||runtime.ca!==writer.ca)return null;
        const bound=await sql<{allowed:boolean}[]>`select platform.authorize_new_client_budget_v1(${id},${actor}::uuid,${runtime.project},${runtime.model},${fingerprint}) as allowed`;
        return bound.length===1&&bound[0].allowed===true?fingerprint:null;
      };
      if(signal.aborted)return fail(408,"REQUEST_ABORTED");
      if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
      const writer=resolveConversationWriter(id);
      if(!writer)return fail(503,unavailable);
      const binding=await gate(writer);
      if(!binding)return fail(409,"CLIENT_NOT_READY");
      if(signal.aborted)return fail(408,"REQUEST_ABORTED");
      if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
      if(!sameConversationWriter(writer,resolveConversationWriter(id)))return fail(409,"CONNECTION_REVERIFY_REQUIRED");
      const value=await read(writer);
      if(signal.aborted)return fail(408,"REQUEST_ABORTED");
      if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
      if(!sameConversationWriter(writer,resolveConversationWriter(id))||await gate(writer)!==binding)return fail(409,"CONNECTION_REVERIFY_REQUIRED");
      used=writer;
      return {ok:true as const,value};
    });
    // Never release data after an uncertain central commit or an observed identity change.
    if(!result.ok)return result;
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
    if(!used||!sameConversationWriter(used,resolveConversationWriter(id)))return fail(409,"CONNECTION_REVERIFY_REQUIRED");
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    return result;
  }catch{return signal.aborted?fail(408,"REQUEST_ABORTED"):fail(503,unavailable);}
}

// Decided reviews, newest decision first. Metadata only: no raw text in the list.
export async function readAdminReviewHistory(input:unknown,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal) {
  const request=parseReviewHistoryRequest(input);
  if(!request||!validKnowledgeCursor(actor))return fail(400,"INVALID_REQUEST");
  const result=await withReviewRead(request.clientId,actor,verifyRoot,signal,"REVIEW_HISTORY_UNAVAILABLE",writer=>readConversationReviewHistory(writer,request,signal));
  if(!result.ok)return result;
  return {ok:true as const,clientId:request.clientId,kind:request.kind,...result.value};
}

// One decided review: original text, stored proposal, decision per item and the knowledge revision an approval produced.
export async function readAdminReviewHistoryDetail(input:unknown,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal) {
  const request=parseReviewHistoryDetailRequest(input);
  if(!request||!validKnowledgeCursor(actor))return fail(400,"INVALID_REQUEST");
  const result=await withReviewRead(request.clientId,actor,verifyRoot,signal,"REVIEW_HISTORY_UNAVAILABLE",writer=>readConversationReviewHistoryDetail(writer,request,signal));
  if(!result.ok)return result;
  const d=result.value;
  if(d.status==="not_found")return fail(404,"REVIEW_HISTORY_NOT_FOUND");
  if(d.status==="too_large")return fail(413,"REVIEW_DETAIL_TOO_LARGE");
  if(d.status!=="ok")return fail(503,"REVIEW_HISTORY_UNAVAILABLE");
  return {ok:true as const,clientId:request.clientId,history:d.history};
}
