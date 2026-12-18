import "server-only";
import { withReviewRead } from "@/app/_lib/admin-review-history";
import { withReviewWrite } from "@/app/_lib/admin-review-decision";
import { readKnowledgeRevisions, restoreKnowledgeRevision } from "@/app/_lib/client-conversation-writer";
import { validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";
import { parseKnowledgeRestoreRequest, parseKnowledgeRevisionsRequest } from "@/app/_lib/review-queue-contract";

const fail=(status:number,code:string)=>({ok:false as const,status,code});

// STEP 06E-2: every revision of one approved entry, newest first. Same release rules as the review reads.
export async function readAdminKnowledgeRevisions(input:unknown,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal) {
  const request=parseKnowledgeRevisionsRequest(input);
  if(!request||!validKnowledgeCursor(actor))return fail(400,"INVALID_REQUEST");
  const result=await withReviewRead(request.clientId,actor,verifyRoot,signal,"KNOWLEDGE_REVISIONS_UNAVAILABLE",writer=>readKnowledgeRevisions(writer,request,signal));
  if(!result.ok)return result;
  const d=result.value;
  if(d.status==="not_found")return fail(404,"KNOWLEDGE_NOT_FOUND");
  if(d.status==="too_large")return fail(413,"KNOWLEDGE_REVISIONS_TOO_LARGE");
  if(d.status!=="ok")return fail(503,"KNOWLEDGE_REVISIONS_UNAVAILABLE");
  return {ok:true as const,clientId:request.clientId,entry:d.entry};
}

// STEP 06E-2: platform root only. Restore an earlier revision as a new revision; CAS on the revision the approver saw.
// Same write rules as approvals: once the write runs its outcome is reported, and a retry with the same requestId replays it.
export async function restoreAdminKnowledgeRevision(input:unknown,actor:string,verifyRoot:()=>Promise<boolean>,signal:AbortSignal) {
  const request=parseKnowledgeRestoreRequest(input);
  if(!request||!validKnowledgeCursor(actor))return fail(400,"INVALID_REQUEST");
  const result=await withReviewWrite(request.clientId,actor,verifyRoot,signal,"KNOWLEDGE_RESTORE_UNAVAILABLE",writer=>restoreKnowledgeRevision(writer,request,actor,signal));
  if(!result.ok)return result;
  const d=result.value;
  if(d.status==="not_found")return fail(404,"KNOWLEDGE_NOT_FOUND");
  if(d.status==="stale")return {ok:false as const,status:409,code:"KNOWLEDGE_RESTORE_STALE",reason:d.reason,currentRevisionNo:d.currentRevisionNo};
  if(d.status==="not_restorable")return {ok:false as const,status:422,code:"KNOWLEDGE_NOT_RESTORABLE",reason:d.reason};
  if(d.status!=="ok")return fail(422,"KNOWLEDGE_RESTORE_REJECTED");
  return {ok:true as const,clientId:request.clientId,entryId:request.entryId,result:d.result,revisionNo:d.revisionNo};
}
