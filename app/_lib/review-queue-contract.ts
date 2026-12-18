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

// STEP 06B-2B-1: stored proposal detail, never a current approval snapshot.
export type ReviewDetailRequest={clientId:string;kind:ReviewKind;reviewId:string;requestVersion:string|null};
export function parseReviewDetailRequest(v:unknown):ReviewDetailRequest|null {
  if(!record(v)||!exact(v,['clientId','kind','reviewId','requestVersion'])||!validKnowledgeClientId(v.clientId)||!validKnowledgeCursor(v.reviewId))return null;
  if(v.kind==='proposal'&&version(v.requestVersion))return {clientId:v.clientId,kind:v.kind,reviewId:v.reviewId,requestVersion:v.requestVersion};
  if(v.kind==='overflow'&&v.requestVersion===null)return {clientId:v.clientId,kind:v.kind,reviewId:v.reviewId,requestVersion:null};
  return null;
}
const detailFail=():never=>{throw Error('REVIEW_DETAIL_INVALID_RESULT');};
const bytes=(v:unknown)=>Buffer.byteLength(JSON.stringify(v),'utf8');
const validText=(v:unknown):v is string=>typeof v==='string'&&!v.includes('\0')&&![...v].some(ch=>ch.length===1&&ch.charCodeAt(0)>=0xd800&&ch.charCodeAt(0)<=0xdfff);
const oneOf=(v:unknown,a:readonly string[])=>typeof v==='string'&&a.includes(v);
const openStates=['draft','pending','conflict'];
const roles=['owner','admin','staff','public'];
const nullableId=(v:unknown)=>v===null||validKnowledgeCursor(v);
const revision=(v:unknown)=>typeof v==='number'&&Number.isInteger(v)&&v>0&&v<=2147483647;
// Snapshots are opaque, untrusted JSON display data. Reject unsafe numeric integers,
// excessive depth and non-JSON values rather than silently changing their meaning.
function validSnapshot(v:unknown):v is Record<string,unknown> {
  if(!record(v))return false;
  let nodes=0;
  function visit(x:unknown,depth:number):boolean {
    if(++nodes>50000||depth>32)return false;
    if(x===null||typeof x==='boolean')return true;
    if(typeof x==='string')return validText(x);
    if(typeof x==='number')return Number.isFinite(x)&&(!Number.isInteger(x)||Number.isSafeInteger(x));
    if(Array.isArray(x))return x.every(y=>visit(y,depth+1));
    return record(x)&&Object.entries(x).every(([k,y])=>validText(k)&&visit(y,depth+1));
  }
  return visit(v,0);
}
export function parseReviewDetailResult(v:unknown,request:ReviewDetailRequest) {
  if(!record(v))return detailFail();
  if(v.status!=='ok'){
    if(!exact(v,['status']))return detailFail();
    switch(v.status){case 'not_found':case 'stale':case 'too_large':case 'invalid':return {status:v.status} as const;default:return detailFail();}
  }
  if(!exact(v,['status','detail'])||!record(v.detail))return detailFail();
  const d=v.detail;
  if(!exact(d,['kind','reviewId','conversationId','reviewStatus','requestVersion','createdAt','source','items'])||d.kind!==request.kind||d.reviewId!==request.reviewId||d.requestVersion!==request.requestVersion||!nullableId(d.conversationId)||!validReviewTime(d.createdAt)||!Array.isArray(d.items)||d.items.length>50)return detailFail();
  if(d.source!==null){
    if(!record(d.source)||!exact(d.source,['messageId','intent','content'])||!validKnowledgeCursor(d.source.messageId)||!validKnowledgeCursor(d.conversationId)||!validText(d.source.content)||Buffer.byteLength(d.source.content)>65536)return detailFail();
    if(request.kind==='overflow'){
      if(d.source.messageId!==request.reviewId||d.source.intent!=='review_overflow')return detailFail();
    }else if(!oneOf(d.source.intent,['general','question','learning','mixed','uncertain','unclassified']))return detailFail();
  }
  if(request.kind==='overflow'){
    if(d.reviewStatus!=='review_overflow'||d.source===null||d.items.length!==0)return detailFail();
  }else if(!oneOf(d.reviewStatus,openStates)||d.items.length===0)return detailFail();
  let previous='',snapshotBytes=0;
  for(const i of d.items){
    if(!record(i)||!exact(i,['itemId','targetType','targetId','operation','baseRevisionNo','beforeSnapshot','proposedSnapshot','proposedMinimumRole','requiredApprovalRole','status'])||!validKnowledgeCursor(i.itemId)||i.itemId<=previous||!oneOf(i.targetType,['category','attribute','entry','relation'])||!nullableId(i.targetId)||!oneOf(i.operation,['create','update','archive','restore'])||!(i.baseRevisionNo===null||revision(i.baseRevisionNo))||(i.operation!=='create'&&(i.targetId===null||i.baseRevisionNo===null))||!oneOf(i.proposedMinimumRole,roles)||!oneOf(i.requiredApprovalRole,['owner','admin'])||!oneOf(i.status,[...openStates,'approved','rejected','cancelled'])||!(i.beforeSnapshot===null||validSnapshot(i.beforeSnapshot))||!validSnapshot(i.proposedSnapshot))return detailFail();
    previous=i.itemId;snapshotBytes+=(i.beforeSnapshot===null?0:bytes(i.beforeSnapshot))+bytes(i.proposedSnapshot);
    if(snapshotBytes>196608)return detailFail();
  }
  if(bytes(v)>262144)return detailFail();
  return {status:'ok' as const,detail:d};
}

// STEP 06B-2B-2B: bind every current reference to the already validated stored detail.
// The result describes a point-in-time local revision, not effective access or approval eligibility.
export function parseReviewCurrentResult(v:unknown,request:ReviewDetailRequest,detail:Record<string,unknown>) {
  if(request.kind!=='proposal'||!version(request.requestVersion)||detail.reviewId!==request.reviewId||detail.requestVersion!==request.requestVersion||!Array.isArray(detail.items)||detail.items.length<1||detail.items.length>50||!record(v))return detailFail();
  if(v.status!=='ok'){
    if(!exact(v,['status']))return detailFail();
    switch(v.status){case 'not_found':case 'stale':case 'too_large':case 'invalid':return {status:v.status} as const;default:return detailFail();}
  }
  if(!exact(v,['status','reviewId','requestVersion','coverage','items'])||v.reviewId!==request.reviewId||v.requestVersion!==request.requestVersion||v.coverage!=='stored_references_only'||!Array.isArray(v.items)||v.items.length!==detail.items.length)return detailFail();
  let total=0;
  for(let index=0;index<detail.items.length;index++){
    const stored=detail.items[index],row=v.items[index];
    if(!record(stored)||!record(row)||!exact(row,['itemId','referenceMode','targets'])||row.itemId!==stored.itemId||!Array.isArray(row.targets)||!record(stored.proposedSnapshot))return detailFail();
    let mode='no_reference';let refs:unknown[]=[];
    if(stored.proposedSnapshot.format==='learning_fact_v3'){
      const cmp=stored.proposedSnapshot.comparison;
      if(stored.targetType!=='entry'||stored.operation!=='create'||stored.targetId!==null||stored.baseRevisionNo!==null||!record(cmp)||!oneOf(cmp.kind,['new','duplicate','update','conflict','uncertain'])||!Array.isArray(cmp.targets)||cmp.targets.length>8)return detailFail();
      mode='learning_targets';refs=cmp.targets;
    }else if(stored.targetId!==null&&stored.baseRevisionNo!==null){
      mode='direct';refs=[{entryId:stored.targetId,baseRevisionNo:stored.baseRevisionNo}];
    }else if(stored.targetId!==null||stored.baseRevisionNo!==null||stored.operation!=='create')return detailFail();
    if(row.referenceMode!==mode||row.targets.length!==refs.length||(total+=refs.length)>100)return detailFail();
    const seen=new Set<string>();
    for(let j=0;j<refs.length;j++){
      const ref=refs[j],target=row.targets[j];
      if(!record(ref)||!exact(ref,['entryId','baseRevisionNo'])||!validKnowledgeCursor(ref.entryId)||!revision(ref.baseRevisionNo)||seen.has(ref.entryId)||!record(target)||!exact(target,['targetType','targetId','baseRevisionNo','currentRevisionNo','localStatus','directMinimumRole','comparisonStatus','lastApprovedSnapshot'])||target.targetType!==stored.targetType||target.targetId!==ref.entryId||target.baseRevisionNo!==ref.baseRevisionNo)return detailFail();
      seen.add(ref.entryId);
      const {currentRevisionNo:rev,localStatus:state,directMinimumRole:role,lastApprovedSnapshot:snap}=target;
      let expected:string;
      if(state===null){if(rev!==null||role!==null||snap!==null)return detailFail();expected='missing';}
      else{
        if(!oneOf(state,['active','archived','draft']))return detailFail();
        if(rev===null){if(state==='active'||role!==null||snap!==null)return detailFail();}
        else{
          if(!revision(rev)||!oneOf(role,roles)||!validSnapshot(snap)||bytes(snap)>65536)return detailFail();
          // Exact top-level fields selected by the current-pointer RPC. Nested JSON remains opaque.
          switch(target.targetType){
            case 'category':if(!exact(snap,['parentId','key','name','description'])||!nullableId(snap.parentId)||!validText(snap.key)||!validText(snap.name)||!(snap.description===null||validText(snap.description)))return detailFail();break;
            case 'attribute':if(!exact(snap,['categoryId','key','label','dataType','validationRules'])||!validKnowledgeCursor(snap.categoryId)||!validText(snap.key)||!validText(snap.label)||!oneOf(snap.dataType,['text','number','boolean','date','datetime','enum','json','reference'])||!record(snap.validationRules))return detailFail();break;
            case 'entry':if(!exact(snap,['categoryId','title','content','attributes'])||!validKnowledgeCursor(snap.categoryId)||!validText(snap.title)||!validText(snap.content)||!record(snap.attributes))return detailFail();break;
            case 'relation':if(!exact(snap,['fromEntryId','toEntryId','relationType','metadata'])||!validKnowledgeCursor(snap.fromEntryId)||!validKnowledgeCursor(snap.toEntryId)||!validText(snap.relationType)||!record(snap.metadata))return detailFail();break;
            default:return detailFail();
          }
        }
        expected=state==='archived'?'archived':state==='draft'?'draft':rev===ref.baseRevisionNo?'same_revision':'revision_changed';
      }
      if(target.comparisonStatus!==expected)return detailFail();
    }
  }
  if(bytes(v)>262144)return detailFail();
  return {status:'ok' as const,comparison:{status:'loaded' as const,coverage:'stored_references_only' as const,items:v.items}};
}

// STEP 06D-1: reject an open proposal or mark an overflow marker as handled. No approval or edit here.
export type ReviewDecisionRequest={clientId:string;kind:ReviewKind;reviewId:string;requestVersion:string|null;requestId:string;reason:string|null};
export const REVIEW_REASON_MAX=500;
export function validReviewReason(v:unknown):v is string {
  return validText(v)&&v===v.trim()&&[...v].length>=1&&[...v].length<=REVIEW_REASON_MAX&&!/[\u0000-\u0009\u000b-\u001f\u007f]/.test(v);
}
export function parseReviewDecisionRequest(v:unknown):ReviewDecisionRequest|null {
  if(!record(v)||!exact(v,['clientId','kind','reviewId','requestVersion','requestId','reason'])||!validKnowledgeClientId(v.clientId)||!validKnowledgeCursor(v.reviewId)||!validKnowledgeCursor(v.requestId))return null;
  if(v.kind==='proposal'&&version(v.requestVersion)&&(v.reason===null||validReviewReason(v.reason)))return {clientId:v.clientId,kind:v.kind,reviewId:v.reviewId,requestVersion:v.requestVersion,requestId:v.requestId,reason:v.reason};
  if(v.kind==='overflow'&&v.requestVersion===null&&v.reason===null)return {clientId:v.clientId,kind:v.kind,reviewId:v.reviewId,requestVersion:null,requestId:v.requestId,reason:null};
  return null;
}
export type ReviewDecisionResult={status:'ok';result:'rejected';requestVersion:string}|{status:'ok';result:'resolved'|'already_done'}|{status:'invalid'|'not_found'|'stale'|'closed'|'too_large'};
export function parseReviewDecisionResult(v:unknown,request:ReviewDecisionRequest):ReviewDecisionResult {
  const fail=():never=>{throw Error('REVIEW_DECISION_INVALID_RESULT');};
  if(!record(v))return fail();
  if(v.status==='ok'){
    if(v.result==='rejected'&&request.kind==='proposal'&&exact(v,['status','result','requestVersion'])&&version(v.requestVersion)&&request.requestVersion!==null&&BigInt(v.requestVersion)===BigInt(request.requestVersion)+BigInt(1))return {status:'ok',result:'rejected',requestVersion:v.requestVersion};
    if(v.result==='resolved'&&request.kind==='overflow'&&exact(v,['status','result']))return {status:'ok',result:'resolved'};
    if(v.result==='already_done'&&exact(v,['status','result']))return {status:'ok',result:'already_done'};
    return fail();
  }
  if(exact(v,['status'])&&oneOf(v.status,['invalid','not_found','stale','closed','too_large']))return {status:v.status as 'invalid'|'not_found'|'stale'|'closed'|'too_large'};
  return fail();
}

// STEP 06D-2: approve an open proposal as a whole. The approver confirms every item's minimum role;
// the browser never supplies an actor or a status.
// STEP 06D-3: an item may carry an approver edit: the text to approve and an explicit action. An update names
// one entry the proposal was compared with and the revision the approver saw. The stored proposal is not changed.
export type ReviewApprovalRole="owner"|"admin"|"staff"|"public";
export type ReviewApprovalEdit={content:string;action:'new'|'update';target:{entryId:string;revisionNo:number}|null;categoryName:string|null};
export type ReviewApprovalItem={itemId:string;minimumRole:ReviewApprovalRole;edit?:ReviewApprovalEdit};
export type ReviewApprovalRequest={clientId:string;reviewId:string;requestVersion:string;requestId:string;items:ReviewApprovalItem[]};
export const REVIEW_APPROVAL_MAX_ITEMS=50, REVIEW_APPROVAL_MAX_TEXT=500, REVIEW_APPROVAL_MAX_BYTES=98304;
// Same bounds as approve_review_v2: code points, not UTF-16 units; whitespace-only text is refused.
const codePoints=(s:string)=>[...s].length;
export const normalizeCategoryName=(s:string)=>s.normalize('NFC').replace(/\s+/g,' ').trim();
function parseApprovalEdit(e:unknown):ReviewApprovalEdit|null {
  if(!record(e)||!exact(e,['content','action','target','categoryName'])||typeof e.content!=='string'||codePoints(e.content)<1||codePoints(e.content)>REVIEW_APPROVAL_MAX_TEXT||!/\S/.test(e.content)||!oneOf(e.action,['new','update']))return null;
  let target:ReviewApprovalEdit['target']=null;
  if(e.action==='update'){
    const t=e.target;
    if(!record(t)||!exact(t,['entryId','revisionNo'])||!validKnowledgeCursor(t.entryId)||typeof t.revisionNo!=='number'||!Number.isInteger(t.revisionNo)||t.revisionNo<1||t.revisionNo>999999999||e.categoryName!==null)return null;
    target={entryId:t.entryId,revisionNo:t.revisionNo};
  }else if(e.target!==null)return null;
  if(e.categoryName!==null&&(typeof e.categoryName!=='string'||codePoints(normalizeCategoryName(e.categoryName))<1||codePoints(normalizeCategoryName(e.categoryName))>200))return null;
  return {content:e.content,action:e.action as 'new'|'update',target,categoryName:e.categoryName as string|null};
}
export function parseReviewApprovalRequest(v:unknown):ReviewApprovalRequest|null {
  if(!record(v)||!exact(v,['clientId','reviewId','requestVersion','requestId','items'])||!validKnowledgeClientId(v.clientId)||!validKnowledgeCursor(v.reviewId)||!validKnowledgeCursor(v.requestId)||!version(v.requestVersion)||!Array.isArray(v.items)||v.items.length<1||v.items.length>REVIEW_APPROVAL_MAX_ITEMS)return null;
  const items:ReviewApprovalItem[]=[],seen=new Set<string>();
  for(const i of v.items){
    if(!record(i)||!(exact(i,['itemId','minimumRole'])||exact(i,['itemId','minimumRole','edit']))||!validKnowledgeCursor(i.itemId)||seen.has(i.itemId)||!oneOf(i.minimumRole,roles))return null;
    seen.add(i.itemId);
    if('edit' in i){const edit=parseApprovalEdit(i.edit);if(!edit)return null;items.push({itemId:i.itemId,minimumRole:i.minimumRole as ReviewApprovalRole,edit});}
    else items.push({itemId:i.itemId,minimumRole:i.minimumRole as ReviewApprovalRole});
  }
  if(new TextEncoder().encode(JSON.stringify(items)).length>REVIEW_APPROVAL_MAX_BYTES)return null;
  return {clientId:v.clientId,reviewId:v.reviewId,requestVersion:v.requestVersion,requestId:v.requestId,items};
}
export const approvalStaleReasons=['version','category','target','duplicate','knowledge_changed'] as const;
export const approvalBlockReasons=['format','uncertain','kind','category','edit'] as const;
export type ReviewApprovalResult=
  {status:'ok';result:'approved';requestVersion:string;created:number;updated:number;categoriesCreated:number}
  |{status:'ok';result:'already_done'}
  |{status:'invalid'|'not_found'|'closed'|'too_large'}
  |{status:'stale';reason:typeof approvalStaleReasons[number];itemId:string|null}
  |{status:'not_approvable';reason:typeof approvalBlockReasons[number];itemId:string};
const count=(v:unknown,max:number)=>typeof v==='number'&&Number.isInteger(v)&&v>=0&&v<=max;
export function parseReviewApprovalResult(v:unknown,request:ReviewApprovalRequest):ReviewApprovalResult {
  const fail=():never=>{throw Error('REVIEW_APPROVAL_INVALID_RESULT');};
  if(!record(v))return fail();
  const n=request.items.length, ids=new Set(request.items.map(i=>i.itemId));
  if(v.status==='ok'){
    if(v.result==='approved'&&exact(v,['status','result','requestVersion','created','updated','categoriesCreated'])&&version(v.requestVersion)&&BigInt(v.requestVersion)===BigInt(request.requestVersion)+BigInt(1)&&count(v.created,n)&&count(v.updated,n)&&(v.created as number)+(v.updated as number)===n&&count(v.categoriesCreated,v.created as number))
      return {status:'ok',result:'approved',requestVersion:v.requestVersion,created:v.created as number,updated:v.updated as number,categoriesCreated:v.categoriesCreated as number};
    if(v.result==='already_done'&&exact(v,['status','result']))return {status:'ok',result:'already_done'};
    return fail();
  }
  if(exact(v,['status'])&&oneOf(v.status,['invalid','not_found','closed','too_large']))return {status:v.status as 'invalid'|'not_found'|'closed'|'too_large'};
  if(v.status==='stale'&&exact(v,['status','reason'])&&v.reason==='version')return {status:'stale',reason:'version',itemId:null};
  if(v.status==='stale'&&exact(v,['status','reason','itemId'])&&oneOf(v.reason,approvalStaleReasons)&&v.reason!=='version'&&typeof v.itemId==='string'&&ids.has(v.itemId))return {status:'stale',reason:v.reason as typeof approvalStaleReasons[number],itemId:v.itemId};
  if(v.status==='not_approvable'&&exact(v,['status','reason','itemId'])&&oneOf(v.reason,approvalBlockReasons)&&typeof v.itemId==='string'&&ids.has(v.itemId))return {status:'not_approvable',reason:v.reason as typeof approvalBlockReasons[number],itemId:v.itemId};
  return fail();
}

// STEP 06E-1: history of decided reviews (approved/rejected proposals, handled overflow markers). Read only.
// The keyset is the decision record (time, record ID), not the review itself.
export type ReviewHistoryCursor={decidedAt:string;eventId:string};
export type ReviewHistoryRequest={clientId:string;kind:ReviewKind;limit:number;cursor:ReviewHistoryCursor|null};
export type ReviewHistoryResult="approved"|"rejected"|"resolved";
export type ReviewHistoryRow=ReviewHistoryCursor&{reviewId:string;conversationId:string;result:ReviewHistoryResult;actorUserId:string;itemCount:number|null};
export function parseReviewHistoryRequest(v:unknown):ReviewHistoryRequest|null {
  if(!record(v)||!exact(v,["clientId","kind","limit","cursor"])||!validKnowledgeClientId(v.clientId)||!(v.kind==="proposal"||v.kind==="overflow")||typeof v.limit!=="number"||!Number.isInteger(v.limit)||v.limit<1||v.limit>50)return null;
  let cursor:ReviewHistoryCursor|null=null;
  if(v.cursor!==null){
    if(!record(v.cursor)||!exact(v.cursor,["decidedAt","eventId"])||!validReviewTime(v.cursor.decidedAt)||!validKnowledgeCursor(v.cursor.eventId))return null;
    cursor={decidedAt:v.cursor.decidedAt,eventId:v.cursor.eventId};
  }
  return {clientId:v.clientId,kind:v.kind,limit:v.limit,cursor};
}
const historyEarlier=(a:ReviewHistoryCursor,b:ReviewHistoryCursor)=>a.decidedAt<b.decidedAt||(a.decidedAt===b.decidedAt&&a.eventId<b.eventId);
export function parseReviewHistoryRows(rows:unknown,request:ReviewHistoryRequest) {
  const fail=():never=>{throw Error("REVIEW_HISTORY_INVALID_RESULT");};
  if(!Array.isArray(rows)||rows.length>request.limit)return fail();
  const items:ReviewHistoryRow[]=[],events=new Set<string>(),reviews=new Set<string>();let prev=request.cursor;
  for(const row of rows){
    if(!record(row)||!exact(row,["event_id","review_id","conversation_id","review_result","review_status","actor_user_id","decided_at","item_count"])||!validKnowledgeCursor(row.event_id)||!validKnowledgeCursor(row.review_id)||!validKnowledgeCursor(row.conversation_id)||!validKnowledgeCursor(row.actor_user_id)||!validReviewTime(row.decided_at)||events.has(row.event_id)||reviews.has(row.review_id))return fail();
    if(request.kind==="proposal"){
      if(!(row.review_result==="approved"||row.review_result==="rejected")||row.review_status!==row.review_result||typeof row.item_count!=="number"||!Number.isInteger(row.item_count)||row.item_count<1||row.item_count>50)return fail();
    }else if(row.review_result!=="resolved"||row.review_status!=="review_overflow"||row.item_count!==null)return fail();
    const item:ReviewHistoryRow={eventId:row.event_id,reviewId:row.review_id,conversationId:row.conversation_id,result:row.review_result as ReviewHistoryResult,actorUserId:row.actor_user_id,decidedAt:row.decided_at,itemCount:row.item_count as number|null};
    if(prev&&!historyEarlier(item,prev))return fail();
    events.add(item.eventId);reviews.add(item.reviewId);items.push(item);prev=item;
  }
  const last=items.at(-1);
  return {items,nextCursor:items.length===request.limit&&last?{decidedAt:last.decidedAt,eventId:last.eventId}:null};
}
export type ReviewHistoryDetailRequest={clientId:string;kind:ReviewKind;reviewId:string};
export function parseReviewHistoryDetailRequest(v:unknown):ReviewHistoryDetailRequest|null {
  if(!record(v)||!exact(v,["clientId","kind","reviewId"])||!validKnowledgeClientId(v.clientId)||!(v.kind==="proposal"||v.kind==="overflow")||!validKnowledgeCursor(v.reviewId))return null;
  return {clientId:v.clientId,kind:v.kind,reviewId:v.reviewId};
}
const entryStates=["active","archived","draft"];
function validHistoryOutcome(o:unknown,result:string):boolean {
  if(result==="rejected")return o===null;
  if(!record(o)||!revision(o.revisionNo))return false;
  if(o.state==="missing"||o.state==="ambiguous")return exact(o,["state","revisionNo"]);
  if(o.state!=="resolved"||!exact(o,["state","entryId","revisionNo","title","content","minimumRole","approvedAt","before","currentRevisionNo","entryStatus"])||!validKnowledgeCursor(o.entryId)||!validText(o.title)||!validText(o.content)||!oneOf(o.minimumRole,roles)||!validReviewTime(o.approvedAt)||!(o.currentRevisionNo===null||revision(o.currentRevisionNo))||!oneOf(o.entryStatus,entryStates))return false;
  if(o.before===null)return true;
  const b=o.before;
  return (o.revisionNo as number)>1&&record(b)&&exact(b,["revisionNo","title","content","minimumRole"])&&b.revisionNo===(o.revisionNo as number)-1&&validText(b.title)&&validText(b.content)&&oneOf(b.minimumRole,roles);
}
const smallCount=(v:unknown)=>v===null||(typeof v==="number"&&Number.isInteger(v)&&v>=0&&v<=50);
export function parseReviewHistoryDetailResult(v:unknown,request:ReviewHistoryDetailRequest) {
  const fail=():never=>{throw Error("REVIEW_HISTORY_INVALID_RESULT");};
  if(!record(v))return fail();
  if(v.status!=="ok"){
    if(!exact(v,["status"]))return fail();
    switch(v.status){case "not_found":case "too_large":case "invalid":return {status:v.status} as const;default:return fail();}
  }
  if(!exact(v,["status","history"])||!record(v.history))return fail();
  const h=v.history;
  if(!exact(h,["kind","reviewId","conversationId","result","requestVersion","createdAt","decidedAt","actorUserId","source","reason","summary","items"])||h.kind!==request.kind||h.reviewId!==request.reviewId||!validKnowledgeCursor(h.conversationId)||!validReviewTime(h.createdAt)||!validReviewTime(h.decidedAt)||!validKnowledgeCursor(h.actorUserId)||!Array.isArray(h.items))return fail();
  if(h.source!==null&&(!record(h.source)||!exact(h.source,["messageId","intent","content"])||!validKnowledgeCursor(h.source.messageId)||!validText(h.source.content)||Buffer.byteLength(h.source.content)>65536))return fail();
  const source=h.source as Record<string,unknown>|null;
  if(request.kind==="overflow"){
    if(h.result!=="resolved"||h.requestVersion!==null||!source||source.messageId!==request.reviewId||source.intent!=="review_overflow"||h.reason!==null||h.summary!==null||h.items.length!==0)return fail();
  }else{
    if(!(h.result==="approved"||h.result==="rejected")||!version(h.requestVersion)||(source&&!oneOf(source.intent,["general","question","learning","mixed","uncertain","unclassified"]))||h.items.length<1||h.items.length>50)return fail();
    if(h.result==="rejected"?!(h.reason===null||validReviewReason(h.reason))||h.summary!==null:h.reason!==null||!record(h.summary)||!exact(h.summary,["edited","selfApproval","categoriesCreated"])||!smallCount(h.summary.edited)||!smallCount(h.summary.categoriesCreated)||!(h.summary.selfApproval===null||typeof h.summary.selfApproval==="boolean"))return fail();
    let previous="",snapshotBytes=0;
    for(const i of h.items){
      if(!record(i)||!exact(i,["itemId","targetType","operation","proposedSnapshot","proposedMinimumRole","status","decidedAt","result"])||!validKnowledgeCursor(i.itemId)||i.itemId<=previous||!oneOf(i.targetType,["category","attribute","entry","relation"])||!oneOf(i.operation,["create","update","archive","restore"])||!validSnapshot(i.proposedSnapshot)||!oneOf(i.proposedMinimumRole,roles)||i.status!==h.result||!validReviewTime(i.decidedAt)||!validHistoryOutcome(i.result,h.result))return fail();
      previous=i.itemId;snapshotBytes+=bytes(i.proposedSnapshot);
      if(snapshotBytes>196608)return fail();
    }
  }
  if(bytes(v)>262144)return fail();
  return {status:"ok" as const,history:h};
}

// STEP 06E-2: version list of one approved knowledge entry and restore of an earlier revision.
// A restore appends a copy of the chosen revision as the newest one; the browser sends the revision it saw (CAS).
export type KnowledgeRevisionsRequest={clientId:string;entryId:string};
export function parseKnowledgeRevisionsRequest(v:unknown):KnowledgeRevisionsRequest|null {
  if(!record(v)||!exact(v,["clientId","entryId"])||!validKnowledgeClientId(v.clientId)||!validKnowledgeCursor(v.entryId))return null;
  return {clientId:v.clientId,entryId:v.entryId};
}
export type KnowledgeRevision={revisionNo:number;title:string;content:string;minimumRole:ReviewApprovalRole;approvedBy:string;approvedAt:string;restoredFrom:{revisionNo:number;fromRevisionNo:number}|null};
export type KnowledgeRevisionsEntry={entryId:string;status:"active"|"archived";currentRevisionNo:number;categoryName:string|null;revisions:KnowledgeRevision[]};
export const KNOWLEDGE_REVISIONS_MAX=100;
export function parseKnowledgeRevisionsResult(v:unknown,request:KnowledgeRevisionsRequest) {
  const fail=():never=>{throw Error("KNOWLEDGE_REVISIONS_INVALID_RESULT");};
  if(!record(v))return fail();
  if(v.status!=="ok"){
    if(!exact(v,["status"]))return fail();
    switch(v.status){case "not_found":case "too_large":case "invalid":return {status:v.status} as const;default:return fail();}
  }
  if(!exact(v,["status","entry"])||!record(v.entry))return fail();
  const e=v.entry;
  if(!exact(e,["entryId","status","currentRevisionNo","categoryName","revisions"])||e.entryId!==request.entryId||!oneOf(e.status,["active","archived"])||!revision(e.currentRevisionNo)||!(e.categoryName===null||validText(e.categoryName))||!Array.isArray(e.revisions)||e.revisions.length<1||e.revisions.length>KNOWLEDGE_REVISIONS_MAX)return fail();
  const revisions:KnowledgeRevision[]=[];let previous=Infinity,current=false;
  for(const r of e.revisions){
    if(!record(r)||!exact(r,["revisionNo","title","content","minimumRole","approvedBy","approvedAt","restoredFrom"])||!revision(r.revisionNo)||(r.revisionNo as number)>=previous||!validText(r.title)||!validText(r.content)||!oneOf(r.minimumRole,roles)||!validKnowledgeCursor(r.approvedBy)||!validReviewTime(r.approvedAt))return fail();
    let restoredFrom:KnowledgeRevision["restoredFrom"]=null;
    if(r.restoredFrom!==null){
      const f=r.restoredFrom;
      if(!record(f)||!exact(f,["revisionNo","fromRevisionNo"])||!revision(f.revisionNo)||!revision(f.fromRevisionNo)||(f.revisionNo as number)>=(r.revisionNo as number)||f.fromRevisionNo!==(r.revisionNo as number)-1)return fail();
      restoredFrom={revisionNo:f.revisionNo as number,fromRevisionNo:f.fromRevisionNo as number};
    }
    if(r.revisionNo===e.currentRevisionNo)current=true;
    previous=r.revisionNo as number;
    revisions.push({revisionNo:r.revisionNo as number,title:r.title as string,content:r.content as string,minimumRole:r.minimumRole as ReviewApprovalRole,approvedBy:r.approvedBy as string,approvedAt:r.approvedAt as string,restoredFrom});
  }
  if(!current||bytes(v)>262144)return fail();
  return {status:"ok" as const,entry:{entryId:e.entryId as string,status:e.status as "active"|"archived",currentRevisionNo:e.currentRevisionNo as number,categoryName:e.categoryName as string|null,revisions} satisfies KnowledgeRevisionsEntry};
}
export type KnowledgeRestoreRequest={clientId:string;entryId:string;expectedRevisionNo:number;restoreRevisionNo:number;requestId:string};
export function parseKnowledgeRestoreRequest(v:unknown):KnowledgeRestoreRequest|null {
  if(!record(v)||!exact(v,["clientId","entryId","expectedRevisionNo","restoreRevisionNo","requestId"])||!validKnowledgeClientId(v.clientId)||!validKnowledgeCursor(v.entryId)||!validKnowledgeCursor(v.requestId)||!revision(v.expectedRevisionNo)||!revision(v.restoreRevisionNo)||(v.restoreRevisionNo as number)>=(v.expectedRevisionNo as number))return null;
  return {clientId:v.clientId,entryId:v.entryId,expectedRevisionNo:v.expectedRevisionNo as number,restoreRevisionNo:v.restoreRevisionNo as number,requestId:v.requestId};
}
export const restoreStaleReasons=["revision","status","category","duplicate"] as const;
export const restoreBlockReasons=["revision","same"] as const;
export type KnowledgeRestoreResult=
  {status:"ok";result:"restored"|"already_done";revisionNo:number}
  |{status:"invalid"|"not_found"}
  |{status:"stale";reason:typeof restoreStaleReasons[number];currentRevisionNo:number|null}
  |{status:"not_restorable";reason:typeof restoreBlockReasons[number]};
export function parseKnowledgeRestoreResult(v:unknown,request:KnowledgeRestoreRequest):KnowledgeRestoreResult {
  const fail=():never=>{throw Error("KNOWLEDGE_RESTORE_INVALID_RESULT");};
  if(!record(v))return fail();
  if(v.status==="ok"&&exact(v,["status","result","revisionNo"])&&(v.result==="restored"||v.result==="already_done")&&v.revisionNo===request.expectedRevisionNo+1)return {status:"ok",result:v.result,revisionNo:v.revisionNo};
  if(exact(v,["status"])&&(v.status==="invalid"||v.status==="not_found"))return {status:v.status};
  if(v.status==="stale"&&v.reason==="revision"&&exact(v,["status","reason","currentRevisionNo"])&&revision(v.currentRevisionNo)&&v.currentRevisionNo!==request.expectedRevisionNo)return {status:"stale",reason:"revision",currentRevisionNo:v.currentRevisionNo as number};
  if(v.status==="stale"&&exact(v,["status","reason"])&&oneOf(v.reason,restoreStaleReasons)&&v.reason!=="revision")return {status:"stale",reason:v.reason as typeof restoreStaleReasons[number],currentRevisionNo:null};
  if(v.status==="not_restorable"&&exact(v,["status","reason"])&&oneOf(v.reason,restoreBlockReasons))return {status:"not_restorable",reason:v.reason as typeof restoreBlockReasons[number]};
  return fail();
}
