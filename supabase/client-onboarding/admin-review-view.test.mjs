import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import ts from 'typescript';

// STEP 06C: display helpers and read-only guards for the admin review screen.
const root=new URL('../../',import.meta.url);
const read=p=>fs.readFileSync(new URL(p,root),'utf8');
const source=read('app/_lib/admin-review-view.ts');
const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ES2022,target:ts.ScriptTarget.ES2022}}).outputText;
const v=await import('data:text/javascript;base64,'+Buffer.from(js).toString('base64'));
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const time='2026-12-18T01:02:03.123456Z';
const row=(n=1,kind='proposal')=>({reviewId:uuid(n),conversationId:uuid(20),sourceMessageId:kind==='overflow'?uuid(n):uuid(21),status:kind==='overflow'?'review_overflow':'conflict',requestVersion:kind==='overflow'?null:'9007199254740993',createdAt:time});

test('queue request keeps 20 per page and the exact microsecond cursor',()=>{
  assert.equal(v.REVIEW_PAGE_SIZE,20);
  assert.deepEqual(v.queueRequestBody('hollobiz','proposal',null),{clientId:'hollobiz',kind:'proposal',limit:20,cursor:null});
  const cursor={createdAt:time,reviewId:uuid(1),extra:'x'};
  assert.deepEqual(v.queueRequestBody('hollobiz','overflow',cursor),{clientId:'hollobiz',kind:'overflow',limit:20,cursor:{createdAt:time,reviewId:uuid(1)}});
});

test('detail request sends the exact bigint version string, and null for overflow',()=>{
  assert.deepEqual(v.detailRequestBody('hollobiz','proposal',row(1)),{clientId:'hollobiz',kind:'proposal',reviewId:uuid(1),requestVersion:'9007199254740993'});
  assert.deepEqual(v.detailRequestBody('cheongmaek','overflow',row(2,'overflow')),{clientId:'cheongmaek',kind:'overflow',reviewId:uuid(2),requestVersion:null});
});

test('client selector hides draft and archived clients and keeps the rest',()=>{
  const list=v.reviewClients([{id:'hollobiz',display_name:'홀로기업',status:'active'},{id:'newco',display_name:'',status:'draft'},{id:'old',display_name:'old',status:'archived'},{id:'cheongmaek',display_name:'청맥병원',status:'suspended'},{bad:true}]);
  assert.deepEqual(list,[{id:'hollobiz',name:'홀로기업',status:'active'},{id:'cheongmaek',name:'청맥병원',status:'suspended'}]);
  assert.deepEqual(v.reviewClients(null),[]);
});

test('queue page parsing binds client and kind and refuses mixed rows',()=>{
  const ok={ok:true,clientId:'hollobiz',kind:'proposal',items:[row(2),row(1)],nextCursor:{createdAt:time,reviewId:uuid(1)}};
  const page=v.parseQueuePage(ok,'hollobiz','proposal');
  assert.equal(page.items.length,2);
  assert.equal(page.nextCursor.createdAt,time);
  assert.equal(v.parseQueuePage(ok,'cheongmaek','proposal'),null);
  assert.equal(v.parseQueuePage(ok,'hollobiz','overflow'),null);
  assert.equal(v.parseQueuePage({...ok,items:[row(1,'overflow')]},'hollobiz','proposal'),null);
  assert.equal(v.parseQueuePage({...ok,items:Array.from({length:21},(_,i)=>row(i+1))},'hollobiz','proposal'),null);
  assert.equal(v.parseQueuePage({ok:false,code:'UNAUTHORIZED'},'hollobiz','proposal'),null);
  const overflow=v.parseQueuePage({ok:true,clientId:'hollobiz',kind:'overflow',items:[row(3,'overflow')],nextCursor:null},'hollobiz','overflow');
  assert.equal(overflow.items[0].requestVersion,null);
});

test('later pages drop rows that are already shown',()=>{
  const merged=v.appendPage([row(3),row(2)],[row(2),row(1)]);
  assert.deepEqual(merged.map(r=>r.reviewId),[uuid(3),uuid(2),uuid(1)]);
});

const target=(n,status='same_revision',extra={})=>({targetType:'entry',targetId:uuid(n),baseRevisionNo:2,currentRevisionNo:status==='missing'?null:2,localStatus:status==='missing'?null:'active',directMinimumRole:status==='missing'?null:'staff',comparisonStatus:status,lastApprovedSnapshot:status==='missing'?null:{categoryId:uuid(9),title:'<b>제목</b>',content:'본문',attributes:{}},...extra});
const item=(n,extra={})=>({itemId:uuid(n),targetType:'entry',targetId:null,operation:'create',baseRevisionNo:null,beforeSnapshot:null,proposedSnapshot:{format:'learning_fact_v3',comparison:{kind:'update',targets:[{entryId:uuid(40),baseRevisionNo:2}]}},proposedMinimumRole:'staff',requiredApprovalRole:'admin',status:'conflict',...extra});
const detail=(extra={},cmp)=>({ok:true,clientId:'hollobiz',detail:{kind:'proposal',reviewId:uuid(1),conversationId:uuid(20),reviewStatus:'conflict',requestVersion:'9007199254740993',createdAt:time,source:{messageId:uuid(21),intent:'learning',content:'<script>alert(1)</script> 원문'},items:[item(30),item(31)],...extra},currentComparison:cmp??{status:'loaded',coverage:'stored_references_only',items:[{itemId:uuid(30),referenceMode:'learning_targets',targets:[target(40)]},{itemId:uuid(31),referenceMode:'learning_targets',targets:[target(41,'missing')]}]}});

test('proposal detail joins each item with its own current comparison',()=>{
  const d=v.parseDetail(detail(),'hollobiz',row(1),'proposal');
  assert.equal(d.items.length,2);
  assert.equal(d.items[0].targets[0].comparisonStatus,'same_revision');
  assert.equal(d.items[1].targets[0].currentRevisionNo,null);
  assert.equal(d.source.content,'<script>alert(1)</script> 원문');
  assert.equal(d.comparison,'loaded');
});

test('detail is refused when it does not match the requested row or comparison',()=>{
  assert.equal(v.parseDetail(detail(),'cheongmaek',row(1),'proposal'),null);
  assert.equal(v.parseDetail(detail(),'hollobiz',row(2),'proposal'),null);
  assert.equal(v.parseDetail(detail({requestVersion:'9007199254740992'}),'hollobiz',row(1),'proposal'),null);
  assert.equal(v.parseDetail(detail({},'not_applicable'),'hollobiz',row(1),'proposal'),null);
  const swapped=detail();swapped.currentComparison.items.reverse();
  assert.equal(v.parseDetail(swapped,'hollobiz',row(1),'proposal'),null);
  const short=detail();short.currentComparison.items.pop();
  assert.equal(v.parseDetail(short,'hollobiz',row(1),'proposal'),null);
  assert.equal(v.parseDetail({ok:false,code:'REVIEW_NOT_FOUND'},'hollobiz',row(1),'proposal'),null);
});

test('overflow detail shows the source only and is not compared',()=>{
  const res={ok:true,clientId:'hollobiz',detail:{kind:'overflow',reviewId:uuid(5),conversationId:uuid(20),reviewStatus:'review_overflow',requestVersion:null,createdAt:time,source:{messageId:uuid(5),intent:'review_overflow',content:'긴 원문'},items:[]},currentComparison:'not_applicable'};
  const d=v.parseDetail(res,'hollobiz',row(5,'overflow'),'overflow');
  assert.equal(d.comparison,'not_applicable');
  assert.equal(d.items.length,0);
  assert.equal(v.parseDetail({...res,currentComparison:{status:'loaded',coverage:'stored_references_only',items:[]}},'hollobiz',row(5,'overflow'),'overflow'),null);
});

test('error codes map to fixed Korean messages and never echo unknown text',()=>{
  assert.match(v.reviewErrorMessage('REVIEW_VERSION_CHANGED'),/변경/);
  assert.match(v.reviewErrorMessage('CLIENT_NOT_READY'),/고객사/);
  assert.equal(v.reviewErrorMessage('<img src=x>','기본'),'기본');
  assert.equal(v.reviewErrorMessage('toString','기본'),'기본');
  assert.equal(v.reviewErrorMessage(undefined,'기본'),'기본');
});

test('display helpers: KST time, opaque JSON text and safe labels',()=>{
  assert.match(v.formatKst(time),/10:02:03/);
  assert.equal(v.formatKst('not-a-time'),'not-a-time');
  assert.equal(v.snapshotText(null),'없음');
  assert.equal(v.snapshotText({a:'<b>x</b>'}),'{\n  "a": "<b>x</b>"\n}');
  const loop={};loop.self=loop;
  assert.equal(v.snapshotText(loop),'표시할 수 없음');
  assert.equal(v.label(v.roleLabels,'owner'),'대표 관리자');
  assert.equal(v.label(v.roleLabels,'constructor'),'constructor');
  assert.equal(v.label(v.roleLabels,null),'—');
  assert.equal(v.shortId(uuid(1)),'00000000');
});

test('review screen: no HTML injection, logging or storage; approve (with item edits)/reject/handled only, no separate edit endpoint',()=>{
  const files=['app/_components/admin-review-browser.tsx','app/_components/admin-review-sheet.tsx','app/_components/admin-review-history-sheet.tsx','app/_components/admin-knowledge-versions.tsx','app/_lib/admin-review-view.ts','app/(page)/admin/reviews/page.tsx'];
  for(const f of files){
    const s=read(f);
    for(const banned of ['dangerouslySetInnerHTML','innerHTML','console.','localStorage','sessionStorage','eval(','new Function','streamdown','Markdown'])assert.ok(!s.includes(banned),`${f} contains ${banned}`);
    const urls=[...s.matchAll(/["'`](\/api\/[^"'`]+)["'`]/g)].map(m=>m[1]);
    for(const u of urls)assert.ok(['/api/admin/clients','/api/admin/review-queue','/api/admin/review-detail','/api/admin/review-decision','/api/admin/review-approval','/api/admin/review-history','/api/admin/review-history-detail','/api/admin/knowledge-revisions','/api/admin/knowledge-restore'].includes(u),`${f} calls ${u}`);
    const code=s.replace(/\/\/.*$/gm,'');
    assert.ok(!/수정하기|편집|edit(?:Review|Proposal)|review-edit/.test(code),`${f} contains an edit action`);
    assert.ok(!/method:\s*["'](PUT|PATCH|DELETE)["']/.test(code),`${f} uses a mutating method`);
  }
  const sheet=read('app/_components/admin-review-sheet.tsx');
  assert.equal([...sheet.matchAll(/\/api\/admin\/review-decision/g)].length,1);
  assert.equal([...sheet.matchAll(/\/api\/admin\/review-approval/g)].length,1);
  assert.match(sheet,/crypto\.randomUUID\(\)/);
  assert.match(read('app/(page)/admin/reviews/page.tsx'),/const session = await getAdminSession\(\);\n  if \(!session\) redirect\("\/admin"\);/);
  // STEP 06E-1: the history sheet is read only: one history detail call, no decision or approval call, no request ID.
  const history=read('app/_components/admin-review-history-sheet.tsx');
  assert.equal([...history.matchAll(/\/api\/admin\/review-history-detail/g)].length,1);
  assert.ok(!/review-decision|review-approval|knowledge-restore|randomUUID/.test(history));
  // STEP 06E-2: restore lives in the version list only: one list call, one restore call, one request ID per attempt.
  const versions=read('app/_components/admin-knowledge-versions.tsx');
  assert.equal([...versions.matchAll(/\/api\/admin\/knowledge-revisions/g)].length,1);
  assert.equal([...versions.matchAll(/\/api\/admin\/knowledge-restore/g)].length,1);
  assert.equal([...versions.matchAll(/crypto\.randomUUID\(\)/g)].length,1);
  assert.ok(!/review-decision|review-approval/.test(versions));
  assert.match(read('app/_components/admin-layout.tsx'),/href: "\/admin\/reviews"/);
});

test('decision body: proposal keeps exact version and reason, overflow sends neither',()=>{
  assert.deepEqual(v.decisionRequestBody('hollobiz','proposal',row(1),uuid(70),'사유'),{clientId:'hollobiz',kind:'proposal',reviewId:uuid(1),requestVersion:'9007199254740993',requestId:uuid(70),reason:'사유'});
  assert.deepEqual(v.decisionRequestBody('hollobiz','overflow',row(1,'overflow'),uuid(70),'사유'),{clientId:'hollobiz',kind:'overflow',reviewId:uuid(1),requestVersion:null,requestId:uuid(70),reason:null});
});

test('reason normalisation trims, turns blank into none and refuses long or control text',()=>{
  assert.deepEqual(v.normalizeReviewReason('  a\r\nb  '),{ok:true,reason:'a\nb'});
  assert.deepEqual(v.normalizeReviewReason('   '),{ok:true,reason:null});
  assert.equal(v.normalizeReviewReason('😀'.repeat(500)).ok,true);
  for(const bad of ['x'.repeat(501),'a\tb','a\u0000b','a\ud800b'])assert.equal(v.normalizeReviewReason(bad).ok,false,JSON.stringify(bad));
});

test('decision result must match the client, kind and row',()=>{
  const ok={ok:true,clientId:'hollobiz',kind:'proposal',reviewId:uuid(1),result:'rejected',requestVersion:'9007199254740994'};
  assert.equal(v.parseDecision(ok,'hollobiz','proposal',row(1)),'rejected');
  assert.equal(v.parseDecision({...ok,kind:'overflow',result:'resolved',requestVersion:null},'hollobiz','overflow',row(1,'overflow')),'resolved');
  assert.equal(v.parseDecision({...ok,result:'already_done',requestVersion:null},'hollobiz','proposal',row(1)),'already_done');
  for(const bad of [{...ok,clientId:'cheongmaek'},{...ok,reviewId:uuid(2)},{...ok,result:'approved'},{...ok,kind:'overflow'},{...ok,ok:false},null])assert.equal(v.parseDecision(bad,'hollobiz','proposal',row(1)),null);
  assert.equal(v.reviewErrorMessage('REVIEW_ALREADY_DECIDED').includes('이미'),true);
});

// STEP 06D-2: approval preview, body and result helpers.
const snap=(o={})=>({format:'learning_fact_v3',intent:'learning',category:{category_id:null,new_category_name:' 주차  안내 ',base_revision_no:null},fact:{evidence:'주차 2대 가능',suggested_minimum_role:'staff',uncertain:false},comparison:{kind:'new',targets:[],exactDuplicateIds:[],normalizedDuplicateIds:[],snapshotFingerprint:'a'.repeat(64)},attributes:[],...o});
const approvalItem=(n,p=snap())=>({itemId:uuid(n),targetType:'entry',targetId:null,operation:'create',baseRevisionNo:null,beforeSnapshot:null,proposedSnapshot:p,proposedMinimumRole:'owner',requiredApprovalRole:'owner',status:'draft',referenceMode:'no_reference',targets:[]});
test('approval preview: new fact in a new category keeps the AI role only as a default',()=>{
  assert.deepEqual(v.approvalPreview(approvalItem(1)),{itemId:uuid(1),action:'create',content:'주차 2대 가능',category:{kind:'new',name:'주차 안내'},targetId:null,suggestedRole:'staff',block:null,targets:[],editable:true});
  const up=v.approvalPreview(approvalItem(2,snap({category:{category_id:uuid(9),new_category_name:null,base_revision_no:1},comparison:{kind:'update',targets:[{entryId:uuid(8),baseRevisionNo:3}]}})));
  assert.deepEqual([up.action,up.targetId,up.category,up.block],['update',uuid(8),{kind:'existing',id:uuid(9)},null]);
});
test('approval preview blocks uncertain, non new/update, new-category update and unknown formats',()=>{
  assert.equal(v.approvalPreview(approvalItem(1,snap({fact:{evidence:'x',suggested_minimum_role:'owner',uncertain:true}}))).block,'uncertain');
  assert.equal(v.approvalPreview(approvalItem(1,snap({fact:{evidence:'x',suggested_minimum_role:'public',uncertain:true}}))).suggestedRole,'owner');
  for(const kind of ['duplicate','conflict','uncertain'])assert.equal(v.approvalPreview(approvalItem(1,snap({comparison:{kind,targets:[{entryId:uuid(8),baseRevisionNo:1}]}}))).block,'kind');
  assert.equal(v.approvalPreview(approvalItem(1,snap({comparison:{kind:'update',targets:[{entryId:uuid(8),baseRevisionNo:1}]}}))).block,'category');
  assert.equal(v.approvalPreview(approvalItem(1,snap({format:'learning_fact_v2'}))).block,'format');
  assert.equal(v.approvalPreview({...approvalItem(1),operation:'update',targetId:uuid(3),baseRevisionNo:1}).block,'format');
  assert.equal(v.approvalPreview(approvalItem(1,snap({fact:{evidence:'  ',suggested_minimum_role:'public',uncertain:false}}))).block,'format');
});
test('approval body sends exact version, requestId and one confirmed role per item',()=>{
  assert.deepEqual(v.approvalRequestBody('hollobiz',row(1),uuid(7),[{itemId:uuid(1),minimumRole:'public',extra:1}]),{clientId:'hollobiz',reviewId:uuid(1),requestVersion:'9007199254740993',requestId:uuid(7),items:[{itemId:uuid(1),minimumRole:'public'}]});
});
test('approval result must match client and row; failures map to fixed text with item number',()=>{
  const ok={ok:true,clientId:'hollobiz',reviewId:uuid(1),result:'approved',requestVersion:'2',created:2,updated:1,categoriesCreated:1};
  assert.deepEqual(v.parseApproval(ok,'hollobiz',row(1)),{result:'approved',created:2,updated:1,categoriesCreated:1});
  assert.equal(v.parseApproval({...ok,clientId:'other'},'hollobiz',row(1)),null);
  assert.equal(v.parseApproval({...ok,reviewId:uuid(2)},'hollobiz',row(1)),null);
  assert.equal(v.parseApproval({...ok,created:-1},'hollobiz',row(1)),null);
  assert.deepEqual(v.parseApproval({ok:true,clientId:'hollobiz',reviewId:uuid(1),result:'already_done',requestVersion:null},'hollobiz',row(1)),{result:'already_done'});
  assert.match(v.approvalDoneMessage({result:'approved',created:2,updated:1,categoriesCreated:1}),/신규 지식 2건, 수정 1건, 새 카테고리 1개/);
  const previews=[v.approvalPreview(approvalItem(1)),v.approvalPreview(approvalItem(2))];
  assert.match(v.approvalFailureMessage({ok:false,code:'REVIEW_APPROVAL_STALE',reason:'duplicate',itemId:uuid(2)},previews),/^항목 2: 같은 내용의 지식이 이미 승인/);
  assert.match(v.approvalFailureMessage({ok:false,code:'REVIEW_NOT_APPROVABLE',reason:'uncertain',itemId:uuid(1)},previews),/^항목 1: /);
  assert.equal(v.approvalFailureMessage({ok:false,code:'REVIEW_APPROVAL_STALE',reason:'<b>x</b>',itemId:uuid(1)},previews),null);
  assert.equal(v.reviewErrorMessage('REVIEW_APPROVAL_UNAVAILABLE').includes('중복 없이'),true);
});

// STEP 06D-3: approver edits sent with the approval.
const editTarget=(id,rev,state='active',snap={categoryId:uuid(9),title:'진료 안내',content:'평일 오전 9시 진료',attributes:{}})=>({targetType:'entry',targetId:id,baseRevisionNo:1,currentRevisionNo:rev,localStatus:state,directMinimumRole:state==='active'?'public':null,comparisonStatus:'changed',lastApprovedSnapshot:state==='active'?snap:null});
const comparedItem=(kind,targets,cat={category_id:uuid(9),new_category_name:null,base_revision_no:1},fact={evidence:'평일 오전 10시 진료',suggested_minimum_role:'public',uncertain:false})=>({...approvalItem(3,snap({category:cat,fact,comparison:{kind,targets:targets.map(t=>({entryId:t.targetId,baseRevisionNo:1})),exactDuplicateIds:[],normalizedDuplicateIds:[],snapshotFingerprint:'a'.repeat(64)}})),referenceMode:'learning_targets',targets});
test('edit targets are the compared entries that are active now, with the revision shown to the approver',()=>{
  const p=v.approvalPreview(comparedItem('duplicate',[editTarget(uuid(8),2),editTarget(uuid(7),null,'archived')]));
  assert.equal(p.block,'kind');assert.equal(p.editable,true);
  assert.deepEqual(p.targets,[{entryId:uuid(8),revisionNo:2,title:'진료 안내',content:'평일 오전 9시 진료'}]);
  assert.deepEqual(v.approvalEditDraft(p),{content:'평일 오전 10시 진료',action:'new',targetId:uuid(8),categoryName:''});
  const up=v.approvalPreview(comparedItem('update',[editTarget(uuid(8),2)]));
  assert.equal(v.approvalEditDraft(up).action,'update');
  assert.equal(v.approvalPreview(approvalItem(1,snap({format:'learning_fact_v2'}))).editable,false);
});
test('edit request: trimmed text, CAS on the shown revision, new category name only for new categories',()=>{
  const p=v.approvalPreview(comparedItem('uncertain',[editTarget(uuid(8),4)]));
  const d=v.approvalEditDraft(p);
  assert.deepEqual(v.approvalEditRequest(p,{...d,content:'  토요일 휴진 '}),{ok:true,edit:{content:'토요일 휴진',action:'new',target:null,categoryName:null}});
  assert.deepEqual(v.approvalEditRequest(p,{...d,action:'update'}),{ok:true,edit:{content:'평일 오전 10시 진료',action:'update',target:{entryId:uuid(8),revisionNo:4},categoryName:null}});
  assert.equal(v.approvalEditRequest(p,{...d,action:'update',targetId:uuid(5)}).ok,false);
  assert.equal(v.approvalEditRequest(p,{...d,content:'   '}).ok,false);
  assert.equal(v.approvalEditRequest(p,{...d,content:'가'.repeat(501)}).ok,false);
  assert.equal(v.approvalEditRequest(p,{...d,content:'😀'.repeat(500)}).ok,true);
  const n=v.approvalPreview(comparedItem('new',[],{category_id:null,new_category_name:'진료 안내',base_revision_no:null}));
  const nd=v.approvalEditDraft(n);
  assert.deepEqual(v.approvalEditRequest(n,nd).edit,{content:'평일 오전 10시 진료',action:'new',target:null,categoryName:null});
  assert.deepEqual(v.approvalEditRequest(n,{...nd,categoryName:' 휴진  안내 '}).edit.categoryName,'휴진 안내');
  assert.equal(v.approvalEditRequest(n,{...nd,categoryName:'  '}).ok,false);
  assert.deepEqual(v.approvalRequestBody('hollobiz',row(1),uuid(7),[{itemId:uuid(3),minimumRole:'staff',edit:{content:'x',action:'update',target:{entryId:uuid(8),revisionNo:4,extra:1},categoryName:null,extra:1}}]).items,[{itemId:uuid(3),minimumRole:'staff',edit:{content:'x',action:'update',target:{entryId:uuid(8),revisionNo:4},categoryName:null}}]);
  assert.match(v.approvalFailureMessage({ok:false,code:'REVIEW_NOT_APPROVABLE',reason:'edit',itemId:uuid(3)},[p]),/^항목 1: 수정할 기존 지식은/);
});

// STEP 06E-1: read-only history list and detail helpers.
const hrow=(n=1,kind='proposal',extra={})=>({eventId:uuid(100+n),reviewId:uuid(n),conversationId:uuid(20),result:kind==='overflow'?'resolved':'approved',actorUserId:uuid(900),decidedAt:time,itemCount:kind==='overflow'?null:2,...extra});
test('history request and page keep the decision cursor exactly and refuse mixed kinds',()=>{
  assert.deepEqual(v.historyRequestBody('hollobiz','proposal',{decidedAt:time,eventId:uuid(101),extra:1}),{clientId:'hollobiz',kind:'proposal',limit:20,cursor:{decidedAt:time,eventId:uuid(101)}});
  assert.deepEqual(v.historyDetailRequestBody('hollobiz','overflow',hrow(1,'overflow')),{clientId:'hollobiz',kind:'overflow',reviewId:uuid(1)});
  const page=v.parseHistoryPage({ok:true,clientId:'hollobiz',kind:'proposal',items:[hrow(2),hrow(1,'proposal',{result:'rejected'})],nextCursor:{decidedAt:time,eventId:uuid(101)}},'hollobiz','proposal');
  assert.equal(page.items.length,2);assert.equal(page.nextCursor.decidedAt,time);
  for(const bad of [{items:[hrow(1,'overflow')]},{items:[hrow(1,'proposal',{itemCount:null})]},{items:[hrow(1,'proposal',{result:'resolved'})]},{items:[hrow(1,'proposal',{result:'deleted'})]},{clientId:'cheongmaek'},{kind:'overflow'},{nextCursor:{decidedAt:time}}])
    assert.equal(v.parseHistoryPage({ok:true,clientId:'hollobiz',kind:'proposal',items:[hrow(1)],nextCursor:null,...bad},'hollobiz','proposal'),null,JSON.stringify(bad));
  assert.deepEqual(v.appendHistoryPage([hrow(1)],[hrow(1),hrow(2)]).map(r=>r.eventId),[uuid(101),uuid(102)]);
});
test('history detail: approved before/after, rejected reason, overflow source; inconsistent shapes refused',()=>{
  const out={state:'resolved',entryId:uuid(50),revisionNo:2,title:'진료 안내',content:'평일 10시',minimumRole:'public',approvedAt:time,before:{revisionNo:1,title:'진료 안내',content:'평일 9시',minimumRole:'staff'},currentRevisionNo:3,entryStatus:'active'};
  const base={ok:true,clientId:'hollobiz',history:{kind:'proposal',reviewId:uuid(1),conversationId:uuid(20),result:'approved',requestVersion:'2',createdAt:time,decidedAt:time,actorUserId:uuid(900),source:null,reason:null,summary:{edited:1,selfApproval:true,categoriesCreated:0},items:[{itemId:uuid(11),targetType:'entry',operation:'create',proposedSnapshot:{format:'learning_fact_v3',fact:{evidence:'평일 10시 진료',uncertain:false},category:{new_category_name:null}},proposedMinimumRole:'public',status:'approved',decidedAt:time,result:out}]}};
  const d=v.parseHistoryDetail(base,'hollobiz','proposal',hrow(1));
  assert.equal(d.items[0].result.before.content,'평일 9시');assert.equal(d.summary.selfApproval,true);
  assert.deepEqual(v.historyCurrentLabel(d.items[0].result),{label:'이후 변경됨 (현재 3번째 버전)',variant:'destructive'});
  assert.equal(v.historyCurrentLabel({...out,currentRevisionNo:2}).label,'현재 적용 중');
  assert.equal(v.historyCurrentLabel({...out,entryStatus:'archived'}).label,'보관됨');
  assert.deepEqual(v.proposedFact(base.history.items[0].proposedSnapshot),{content:'평일 10시 진료',category:null,uncertain:false});
  assert.equal(v.proposedFact({format:'other'}),null);
  const rejected={...base,history:{...base.history,result:'rejected',reason:'근거 부족',summary:null,items:[{...base.history.items[0],status:'rejected',result:null}]}};
  assert.equal(v.parseHistoryDetail(rejected,'hollobiz','proposal',hrow(1,'proposal',{result:'rejected'})).reason,'근거 부족');
  const overflow={ok:true,clientId:'hollobiz',history:{kind:'overflow',reviewId:uuid(1),conversationId:uuid(20),result:'resolved',requestVersion:null,createdAt:time,decidedAt:time,actorUserId:uuid(900),source:{messageId:uuid(1),intent:'review_overflow',content:'원문'},reason:null,summary:null,items:[]}};
  assert.equal(v.parseHistoryDetail(overflow,'hollobiz','overflow',hrow(1,'overflow')).source.content,'원문');
  for(const h of [{result:'rejected'},{reviewId:uuid(2)},{items:[]},{items:[{...base.history.items[0],result:null}]},{items:[{...base.history.items[0],result:{...out,before:{revisionNo:1}}}]},{summary:{edited:-1,selfApproval:null,categoriesCreated:null}}])
    assert.equal(v.parseHistoryDetail({...base,history:{...base.history,...h}},'hollobiz','proposal',hrow(1)),null,JSON.stringify(h));
  assert.equal(v.parseHistoryDetail({...overflow,history:{...overflow.history,source:null}},'hollobiz','overflow',hrow(1,'overflow')),null);
  assert.equal(v.actorLabel(uuid(900),uuid(900)),'나');assert.equal(v.actorLabel(uuid(900),uuid(901)),'다른 관리자 (00000000)');assert.equal(v.actorLabel(uuid(900),null),'다른 관리자 (00000000)');
});

test('knowledge versions: list and restore bodies, current revision required, restore CAS result checked',()=>{
  assert.deepEqual(v.knowledgeRevisionsRequestBody('hollobiz',uuid(50)),{clientId:'hollobiz',entryId:uuid(50)});
  assert.deepEqual(v.knowledgeRestoreRequestBody('hollobiz',uuid(50),3,1,uuid(77)),{clientId:'hollobiz',entryId:uuid(50),expectedRevisionNo:3,restoreRevisionNo:1,requestId:uuid(77)});
  const r=(n,extra={})=>({revisionNo:n,title:'t',content:'<b>c</b>',minimumRole:'public',approvedBy:uuid(9),approvedAt:'2026-12-18T01:00:00.123456Z',restoredFrom:null,...extra});
  const ok={ok:true,clientId:'hollobiz',entry:{entryId:uuid(50),status:'active',currentRevisionNo:2,categoryName:null,revisions:[r(2,{restoredFrom:{revisionNo:1,fromRevisionNo:1}}),r(1)]}};
  const parsed=v.parseKnowledgeVersions(ok,'hollobiz',uuid(50));
  assert.equal(parsed.revisions[0].restoredFrom.revisionNo,1);assert.equal(parsed.revisions[1].content,'<b>c</b>');
  for(const bad of [{...ok,clientId:'cheongmaek'},{...ok,entry:{...ok.entry,entryId:uuid(51)}},{...ok,entry:{...ok.entry,currentRevisionNo:3}},{...ok,entry:{...ok.entry,status:'draft'}},{...ok,entry:{...ok.entry,revisions:[]}},{...ok,entry:{...ok.entry,revisions:[r(2,{content:null})]}},{...ok,ok:false}])
    assert.equal(v.parseKnowledgeVersions(bad,'hollobiz',uuid(50)),null);
  assert.deepEqual(v.parseKnowledgeRestore({ok:true,clientId:'hollobiz',entryId:uuid(50),result:'restored',revisionNo:4},'hollobiz',uuid(50),3),{result:'restored',revisionNo:4});
  assert.equal(v.parseKnowledgeRestore({ok:true,clientId:'hollobiz',entryId:uuid(50),result:'restored',revisionNo:5},'hollobiz',uuid(50),3),null);
  assert.equal(v.parseKnowledgeRestore({ok:true,clientId:'hollobiz',entryId:uuid(51),result:'restored',revisionNo:4},'hollobiz',uuid(50),3),null);
  assert.match(v.restoreFailureMessage({ok:false,code:'KNOWLEDGE_RESTORE_STALE',reason:'revision',currentRevisionNo:5}),/다른 버전으로 바뀌었습니다/);
  assert.match(v.restoreFailureMessage({ok:false,code:'KNOWLEDGE_NOT_RESTORABLE',reason:'same'}),/현재 버전과 내용이 같아/);
  assert.equal(v.restoreFailureMessage({ok:false,code:'KNOWLEDGE_RESTORE_STALE',reason:'constructor'}),null);
  assert.match(v.reviewErrorMessage('KNOWLEDGE_RESTORE_UNAVAILABLE'),/중복 없이/);
});
