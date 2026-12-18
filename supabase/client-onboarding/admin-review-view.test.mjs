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

test('review screen: no HTML injection, logging or storage; only reject/handled decisions, never approve or edit',()=>{
  const files=['app/_components/admin-review-browser.tsx','app/_components/admin-review-sheet.tsx','app/_lib/admin-review-view.ts','app/(page)/admin/reviews/page.tsx'];
  for(const f of files){
    const s=read(f);
    for(const banned of ['dangerouslySetInnerHTML','innerHTML','console.','localStorage','sessionStorage','eval(','new Function','streamdown','Markdown'])assert.ok(!s.includes(banned),`${f} contains ${banned}`);
    const urls=[...s.matchAll(/["'`](\/api\/[^"'`]+)["'`]/g)].map(m=>m[1]);
    for(const u of urls)assert.ok(['/api/admin/clients','/api/admin/review-queue','/api/admin/review-detail','/api/admin/review-decision'].includes(u),`${f} calls ${u}`);
    const code=s.replace(/\/\/.*$/gm,'');
    assert.ok(!/approve(?!d)|승인하기|수정하기|승인 확정/.test(code),`${f} contains an approve or edit action`);
    assert.ok(!/method:\s*["'](PUT|PATCH|DELETE)["']/.test(code),`${f} uses a mutating method`);
  }
  const sheet=read('app/_components/admin-review-sheet.tsx');
  assert.equal([...sheet.matchAll(/\/api\/admin\/review-decision/g)].length,1);
  assert.match(sheet,/crypto\.randomUUID\(\)/);
  assert.match(read('app/(page)/admin/reviews/page.tsx'),/if \(!\(await getAdminSession\(\)\)\) redirect\("\/admin"\)/);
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
