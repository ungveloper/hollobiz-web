import "server-only";
import { withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { getClientSupabaseConfig } from "@/app/_lib/client-infrastructure";
import { decideConversationReview, resolveConversationWriter, sameConversationWriter, type ConversationWriter } from "@/app/_lib/client-conversation-writer";
import { validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";
import { parseReviewDecisionRequest } from "@/app/_lib/review-queue-contract";

type Failure={ok:false;status:number;code:string};
const fail=(status:number,code:string):Failure=>({ok:false,status,code});
// STEP 06D-1: platform root only. Reject an open proposal or mark an overflow marker handled; never approve or edit.
export async function decideAdminReview(input:unknown,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal) {
  const request=parseReviewDecisionRequest(input);
  if(!request||!validKnowledgeCursor(actor))return fail(400,"INVALID_REQUEST");
  const id=request.clientId;
  if(signal.aborted)return fail(408,"REQUEST_ABORTED");
  try{
    if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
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
      if(!writer)return fail(503,"REVIEW_DECISION_UNAVAILABLE");
      const binding=await gate(writer);
      if(!binding)return fail(409,"CLIENT_NOT_READY");
      if(signal.aborted)return fail(408,"REQUEST_ABORTED");
      if(!await verifyRoot())return fail(401,"UNAUTHORIZED");
      if(!sameConversationWriter(writer,resolveConversationWriter(id)))return fail(409,"CONNECTION_REVERIFY_REQUIRED");
      // Last check before the tenant write. Once the decision commits, report its outcome even if the
      // request is later aborted; the browser keeps the same requestId so a retry is an idempotent replay.
      const decision=await decideConversationReview(writer,request,actor,signal);
      return {ok:true as const,decision};
    });
    if(!result.ok)return result;
    const d=result.decision;
    if(d.status==='not_found')return fail(404,"REVIEW_NOT_FOUND");
    if(d.status==='stale')return fail(409,"REVIEW_VERSION_CHANGED");
    if(d.status==='closed')return fail(409,"REVIEW_ALREADY_DECIDED");
    if(d.status==='too_large')return fail(413,"REVIEW_DECISION_TOO_LARGE");
    if(d.status!=='ok')return fail(422,"REVIEW_DECISION_REJECTED");
    return {ok:true as const,clientId:id,kind:request.kind,reviewId:request.reviewId,result:d.result,requestVersion:'requestVersion' in d?d.requestVersion:null};
  }catch{return signal.aborted?fail(408,"REQUEST_ABORTED"):fail(503,"REVIEW_DECISION_UNAVAILABLE");}
}
