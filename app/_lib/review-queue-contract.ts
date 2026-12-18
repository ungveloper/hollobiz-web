import { validKnowledgeClientId, validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";

export type ReviewKind = "proposal" | "overflow";
export type ReviewCursor = { createdAt: string; reviewId: string };
export type ReviewQueueRequest = {clientId:string;kind:ReviewKind;limit:number;cursor:ReviewCursor|null};
export type ReviewQueueRow = ReviewCursor & {conversationId:string;sourceMessageId:string|null;status:"draft"|"pending"|"conflict"|"review_overflow";requestVersion:string|null};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const exact=(v:Record<string,unknown>,keys:string[])=>Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
// UTC microseconds are part of the keyset. Never round-trip a cursor through Date.
export function validReviewTime(v:unknown):v is string {
  if(typeof v!=="string"||! /^[1-9][0-9]{3}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{6}Z$/.test(v))return false;
  const ms=v.slice(0,23)+"Z", n=Date.parse(ms);
  return Number.isFinite(n)&&new Date(n).toISOString()===ms;
}
export function parseReviewQueueRequest(v:unknown):ReviewQueueRequest|null {
  if(!record(v)||!exact(v,["clientId","kind","limit","cursor"])||!validKnowledgeClientId(v.clientId)||!(v.kind==="proposal"||v.kind==="overflow")||typeof v.limit!=="number"||!Number.isInteger(v.limit)||v.limit<1||v.limit>50)return null;
  let cursor:ReviewCursor|null=null;
  if(v.cursor!==null){
    if(!record(v.cursor)||!exact(v.cursor,["createdAt","reviewId"])||!validReviewTime(v.cursor.createdAt)||!validKnowledgeCursor(v.cursor.reviewId))return null;
    cursor={createdAt:v.cursor.createdAt,reviewId:v.cursor.reviewId};
  }
  return {clientId:v.clientId,kind:v.kind,limit:v.limit,cursor};
}
const earlier=(a:ReviewCursor,b:ReviewCursor)=>a.createdAt<b.createdAt||(a.createdAt===b.createdAt&&a.reviewId<b.reviewId);
const version=(v:unknown):v is string=>typeof v==="string"&&/^[1-9][0-9]{0,18}$/.test(v)&&BigInt(v)<=BigInt("9223372036854775807");
export function parseReviewQueueRows(rows:unknown,request:ReviewQueueRequest) {
  if(!Array.isArray(rows)||rows.length>request.limit)throw Error("REVIEW_QUEUE_INVALID_RESULT");
  const items:ReviewQueueRow[]=[];const seen=new Set<string>();let prev=request.cursor;
  for(const row of rows){
    if(!record(row)||!exact(row,["review_id","conversation_id","source_message_id","review_status","request_version","created_at"])||!validKnowledgeCursor(row.review_id)||!validKnowledgeCursor(row.conversation_id)||!(row.source_message_id===null||validKnowledgeCursor(row.source_message_id))||!validReviewTime(row.created_at)||seen.has(row.review_id))throw Error("REVIEW_QUEUE_INVALID_RESULT");
    const status=row.review_status, rev=row.request_version;
    if(request.kind==="proposal"){
      if(!(status==="draft"||status==="pending"||status==="conflict")||!version(rev))throw Error("REVIEW_QUEUE_INVALID_RESULT");
    }else if(status!=="review_overflow"||rev!==null||row.source_message_id!==row.review_id)throw Error("REVIEW_QUEUE_INVALID_RESULT");
    const item:ReviewQueueRow={reviewId:row.review_id,conversationId:row.conversation_id,sourceMessageId:row.source_message_id,status:status as ReviewQueueRow["status"],requestVersion:rev as string|null,createdAt:row.created_at};
    if(prev&&!earlier(item,prev))throw Error("REVIEW_QUEUE_INVALID_RESULT");
    seen.add(item.reviewId);items.push(item);prev=item;
  }
  const last=items.at(-1);
  // A full page permits another request, but does not prove that another row exists.
  return {items,nextCursor:items.length===request.limit&&last?{createdAt:last.createdAt,reviewId:last.reviewId}:null};
}
