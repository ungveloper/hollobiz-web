import "server-only";
import { withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { getClientSupabaseConfig } from "@/app/_lib/client-infrastructure";
import { approveConversationReview, decideConversationReview, resolveConversationWriter, sameConversationWriter, type ConversationWriter } from "@/app/_lib/client-conversation-writer";
import { validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";
import { parseReviewApprovalRequest, parseReviewDecisionRequest } from "@/app/_lib/review-queue-contract";

type Failure={ok:false;status:number;code:string};
const fail=(status:number,code:string):Failure=>({ok:false,status,code});
// Shared by reject/resolve (06D-1) and approve (06D-2): platform root, central runtime lock, runtime gate and
// writer identity are rechecked before the single tenant write. Once the write runs, its outcome is reported
// even if the request is later aborted; the browser keeps the same requestId so a retry is an idempotent replay.
export async function withReviewWrite<T>(id:string,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal,unavailable:string,write:(writer:ConversationWriter)=>Promise<T>):Promise<Failure|{ok:true;value:T}> {
  if(signal.aborted)return fail(408,"REQUEST_ABORTED");
  try{
    if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
    return await withRuntimeLock(id,async sql=>{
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
      return {ok:true as const,value:await write(writer)};
    });
  }catch{return signal.aborted?fail(408,"REQUEST_ABORTED"):fail(503,unavailable);}
}

// STEP 06D-1: platform root only. Reject an open proposal or mark an overflow marker handled; never approve or edit.
export async function decideAdminReview(input:unknown,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal) {
  const request=parseReviewDecisionRequest(input);
  if(!request||!validKnowledgeCursor(actor))return fail(400,"INVALID_REQUEST");
  const result=await withReviewWrite(request.clientId,actor,verifyRoot,signal,"REVIEW_DECISION_UNAVAILABLE",writer=>decideConversationReview(writer,request,actor,signal));
  if(!result.ok)return result;
  const d=result.value;
  if(d.status==='not_found')return fail(404,"REVIEW_NOT_FOUND");
  if(d.status==='stale')return fail(409,"REVIEW_VERSION_CHANGED");
  if(d.status==='closed')return fail(409,"REVIEW_ALREADY_DECIDED");
  if(d.status==='too_large')return fail(413,"REVIEW_DECISION_TOO_LARGE");
  if(d.status!=='ok')return fail(422,"REVIEW_DECISION_REJECTED");
  return {ok:true as const,clientId:request.clientId,kind:request.kind,reviewId:request.reviewId,result:d.result,requestVersion:'requestVersion' in d?d.requestVersion:null};
}

// STEP 06D-2: platform root only. Approve a whole open proposal with the confirmed minimum role per item.
// Stale and unsupported outcomes carry a fixed reason and the item ID only; no stored text leaves the server here.
export async function approveAdminReview(input:unknown,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal) {
  const request=parseReviewApprovalRequest(input);
  if(!request||!validKnowledgeCursor(actor))return fail(400,"INVALID_REQUEST");
  const result=await withReviewWrite(request.clientId,actor,verifyRoot,signal,"REVIEW_APPROVAL_UNAVAILABLE",writer=>approveConversationReview(writer,request,actor,signal));
  if(!result.ok)return result;
  const d=result.value;
  if(d.status==='not_found')return fail(404,"REVIEW_NOT_FOUND");
  if(d.status==='closed')return fail(409,"REVIEW_ALREADY_DECIDED");
  if(d.status==='too_large')return fail(413,"REVIEW_DECISION_TOO_LARGE");
  if(d.status==='stale'&&d.reason==='version')return fail(409,"REVIEW_VERSION_CHANGED");
  if(d.status==='stale')return {ok:false as const,status:409,code:"REVIEW_APPROVAL_STALE",reason:d.reason,itemId:d.itemId};
  if(d.status==='not_approvable')return {ok:false as const,status:422,code:"REVIEW_NOT_APPROVABLE",reason:d.reason,itemId:d.itemId};
  if(d.status!=='ok')return fail(422,"REVIEW_DECISION_REJECTED");
  if(d.result==='already_done')return {ok:true as const,clientId:request.clientId,reviewId:request.reviewId,result:'already_done' as const,requestVersion:null,created:null,updated:null,categoriesCreated:null};
  return {ok:true as const,clientId:request.clientId,reviewId:request.reviewId,result:'approved' as const,requestVersion:d.requestVersion,created:d.created,updated:d.updated,categoriesCreated:d.categoriesCreated};
}
