import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
// STEP 06E-1: mocked history routes and server path. The SQL functions themselves are verified by the
// 26-review-history.sql fixture and a local PostgreSQL 16 run; this file covers authorization order, input and result handling.
const nativeRequire=createRequire(import.meta.url), uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(900), date='2026-12-18T01:00:00.123456Z', later='2026-12-18T02:00:00.654321Z';
const row=(n=1,kind='proposal',time=date,extra={})=>({event_id:uuid(100+n),review_id:uuid(n),conversation_id:uuid(20),review_result:kind==='overflow'?'resolved':'approved',review_status:kind==='overflow'?'review_overflow':'approved',actor_user_id:actor,decided_at:time,item_count:kind==='overflow'?null:2,...extra});
const listInput=(kind='proposal',extra={})=>({clientId:'hollobiz',kind,limit:2,cursor:null,...extra});
const detailInput=(kind='proposal',extra={})=>({clientId:'hollobiz',kind,reviewId:uuid(1),...extra});
const fact=(evidence)=>({format:'learning_fact_v3',intent:'learning',category:{category_id:null,new_category_name:'주차 안내',base_revision_no:null},fact:{evidence,suggested_minimum_role:'public',uncertain:false},comparison:{kind:'new',targets:[]},attributes:[]});
const resolved=(extra={})=>({state:'resolved',entryId:uuid(50),revisionNo:2,title:'진료 안내',content:'평일 오전 10시부터 진료',minimumRole:'public',approvedAt:later,before:{revisionNo:1,title:'진료 안내',content:'평일 오전 9시 진료',minimumRole:'public'},currentRevisionNo:2,entryStatus:'active',...extra});
const item=(n,extra={})=>({itemId:uuid(10+n),targetType:'entry',operation:'create',proposedSnapshot:fact('평일 오전 10시 진료'),proposedMinimumRole:'public',status:'approved',decidedAt:later,result:resolved(),...extra});
const approvedHistory=(extra={})=>({kind:'proposal',reviewId:uuid(1),conversationId:uuid(20),result:'approved',requestVersion:'9007199254740994',createdAt:date,decidedAt:later,actorUserId:actor,source:{messageId:uuid(21),intent:'learning',content:'<script>평일 10시</script>'},reason:null,summary:{edited:1,selfApproval:false,categoriesCreated:0},items:[item(1),item(2,{result:{state:'ambiguous',revisionNo:3}})],...extra});
const rejectedHistory=(extra={})=>approvedHistory({result:'rejected',reason:'근거 부족',summary:null,items:[item(1,{status:'rejected',result:null})],...extra});
const overflowHistory=(extra={})=>({kind:'overflow',reviewId:uuid(1),conversationId:uuid(20),result:'resolved',requestVersion:null,createdAt:date,decidedAt:later,actorUserId:actor,source:{messageId:uuid(1),intent:'review_overflow',content:'긴 원문'},reason:null,summary:null,items:[],...extra});
function harness(options={}){
 const id=options.id??'hollobiz',writer={id,project:'fixture-project',host:'fixture-host',ca:'fixture-ca',password:'fixture-secret'},events=[],controller=new AbortController();let held=false,changed=false,authCalls=0,gateCalls=0;
 const postgres=opts=>{
  assert.equal(opts.username,id+'_conv_write.'+writer.project);assert.equal(opts.ssl.rejectUnauthorized,true);assert.ok(held);events.push('connect');let open=false;
  const sql=async(parts,...args)=>{const q=parts.join('?').trim();assert.ok(held);
   if(q==='begin read only'||q==='begin isolation level repeatable read read only'){assert.ok(!open);open=true;events.push(q==='begin read only'?'begin':'begin-rr');return [];}
   assert.ok(open);
   if(q==='commit'){events.push('db-commit');if(options.dbCommit)throw Error('private db error');open=false;return [];}
   if(q==='rollback'){events.push('rollback');open=false;return [];}
   if(q.startsWith('set local '))return [];
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:!options.writerAcl}];
   if(q.includes('conversation_writer_identity_v1() as client_id'))return [{client_id:options.foreignIdentity?'foreign':id}];
   if(q.includes("read_review_history_detail_v1(text,text,uuid)')")&&q.includes('p.prosrc=?')){events.push('history-acl');
    assert.ok(q.includes('review_history_read')&&q.includes('review_history_idx')&&q.includes("'SELECT'"));
    const bodies=args.filter(v=>typeof v==='string'&&v.includes(`p_client is distinct from '${id}'`));assert.equal(bodies.length,2);
    const grants=JSON.parse(args.find(v=>typeof v==='string'&&v.startsWith('["')));assert.ok(grants.includes('knowledge_revisions.content')&&grants.includes('approval_events.reason')&&!grants.some(g=>/billing|proposed_by|idempotency|correlation|before_snapshot|categories\.|attribute/.test(g)));
    return [{allowed:!options.historyAcl}];}
   if(q.includes('from ai_knowledge.read_review_history_v1(')){events.push('read');assert.ok(q.includes('SS.US')&&q.includes('order by q.decided_at desc,q.event_id desc'));assert.deepEqual(args,[id,options.kind??'proposal',options.cursor?.decidedAt??null,options.cursor?.eventId??null,options.limit??2]);if(options.readError)throw Error('private db error');if(options.rotate)changed=true;if(options.abort)controller.abort();return options.rows??[row(2,options.kind),row(1,options.kind)];}
   if(q.includes('select ai_knowledge.read_review_history_detail_v1(')){events.push('detail');assert.deepEqual(args,[id,options.kind??'proposal',options.reviewId??uuid(1)]);if(options.readError)throw Error('private db error');return [{result:options.result??{status:'ok',history:approvedHistory()}}];}
   throw Error('unexpected SQL '+q.slice(0,80));
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const stubs={
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{assert.equal(client,id);assert.ok(!held);held=true;events.push('lock');try{const result=await work(async(parts,...args)=>{const q=parts.join('?');assert.equal(args[0],id);assert.equal(args[1],actor);if(q.includes('client_runtime_state_v1')){gateCalls++;return [{status:options.suspendAfter&&gateCalls>1?'suspended':options.state??'active'}];}assert.ok(q.includes('authorize_new_client_budget_v1'));return [{allowed:!options.denyBinding}];});if(options.centralCommit)throw Error('private central error');events.push('central-commit');if(options.rotateAfterCommit)changed=true;return result;}finally{held=false;}}},
  'client-budget-input':{isBudgetClient:v=>['hollobiz','cheongmaek'].includes(v)},
  'new-client-runtime':{resolveNewClientRuntime:()=>({...writer,project:options.foreignRuntime?'foreign':writer.project,model:'fixture-model'})},'new-client-binding':{runtimeFingerprint:()=>'fingerprint'},
  'client-infrastructure':{getClientSupabaseConfig:()=>({url:`https://${options.foreignRuntime?'foreign':writer.project}.supabase.co`})},
  'admin-supabase-auth':{createAdminSupabaseClient:async()=>({}),getAdminSession:async()=>{authCalls++;return options.noAuth||options.revokeAt&&authCalls>=options.revokeAt?null:{user:{id:actor}};}},'supabase-auth-config':{getSupabaseAuthConfig:()=>({origin:'https://example.test'})},
 };
 const modules=new Map();
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='route'?'../../app/api/admin/review-history/route.ts':name==='detail-route'?'../../app/api/admin/review-history-detail/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import');})(),mod,mod.exports);
  if(name==='client-conversation-writer')mod.exports.resolveConversationWriter=()=>changed?{...writer,password:'rotated'}:writer;
  return mod.exports;
 }
 const call=async(route,v,headers={},raw)=>{
  const req=new Request('https://example.test/api/admin/'+(route==='route'?'review-history':'review-history-detail'),{method:'POST',headers:{origin:'https://example.test','content-type':'application/json',...headers},body:raw??JSON.stringify(v),signal:controller.signal});const res=await load(route).POST(req);assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};
 };
 const list=(v=listInput(options.kind,{clientId:id,cursor:options.cursor??null,limit:options.limit??2}),headers,raw)=>call('route',v,headers,raw);
 const detail=(v=detailInput(options.kind,{clientId:id,reviewId:options.reviewId??uuid(1)}),headers,raw)=>call('detail-route',v,headers,raw);
 return {list,detail,events,controller};
}

test('list: read-only transaction, boundary check, one RPC call, decision cursor with microseconds',async()=>{
 const h=harness({rows:[row(2,'proposal',later),row(1,'proposal',date,{review_result:'rejected',review_status:'rejected',item_count:1})]});const r=await h.list();
 assert.equal(r.status,200);
 assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',kind:'proposal',items:[
  {eventId:uuid(102),reviewId:uuid(2),conversationId:uuid(20),result:'approved',actorUserId:actor,decidedAt:later,itemCount:2},
  {eventId:uuid(101),reviewId:uuid(1),conversationId:uuid(20),result:'rejected',actorUserId:actor,decidedAt:date,itemCount:1}],nextCursor:{decidedAt:date,eventId:uuid(101)}});
 assert.deepEqual(h.events,['lock','connect','begin','history-acl','read','db-commit','central-commit']);
});
test('list: overflow stream is resolved, no item count; short page has no cursor; empty is valid',async()=>{
 const r=await harness({kind:'overflow',rows:[row(1,'overflow')]}).list();assert.equal(r.status,200);assert.equal(r.body.items[0].result,'resolved');assert.equal(r.body.items[0].itemCount,null);assert.equal(r.body.nextCursor,null);
 assert.deepEqual((await harness({rows:[]}).list()).body.items,[]);
 const cursor={decidedAt:later,eventId:uuid(150)};assert.equal((await harness({cursor,rows:[row(1)]}).list()).status,200);
});
test('list: malformed, mismatched, duplicate or unsorted rows fail closed',async()=>{
 for(const rows of [[{...row(),content:'secret'}],[row(1,'proposal',date,{review_status:'rejected'})],[row(1,'proposal',date,{review_result:'resolved'})],[row(1,'proposal',date,{item_count:0})],[row(1,'proposal',date,{item_count:51})],[row(1,'proposal',date,{item_count:null})],[row(1,'proposal',date,{actor_user_id:null})],[row(1,'proposal',date,{decided_at:'infinity'})],[row(1),row(1)],[row(1),row(2,'proposal',date,{review_id:uuid(1)})],[row(1,'proposal',date),row(2,'proposal',later)],[row(1),row(2),row(3)]]){
  const h=harness({rows});const r=await h.list();assert.equal(r.status,503,JSON.stringify(rows));assert.deepEqual(r.body,{ok:false,code:'REVIEW_HISTORY_UNAVAILABLE'});assert.ok(h.events.includes('rollback'));}
 for(const rows of [[row(1)],[row(1,'overflow',date,{item_count:1})],[row(1,'overflow',date,{review_status:'approved'})]])assert.equal((await harness({kind:'overflow',rows}).list()).status,503);
 const cursor={decidedAt:date,eventId:uuid(101)};for(const rows of [[row(1)],[row(2)]])assert.equal((await harness({cursor,rows}).list()).status,503);
});
test('detail: repeatable-read snapshot, boundary check, approved history with before/after released unchanged',async()=>{
 const h=harness();const r=await h.detail();assert.equal(r.status,200);
 assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',history:approvedHistory()});
 assert.deepEqual(h.events,['lock','connect','begin-rr','history-acl','detail','db-commit','central-commit']);
 for(const result of [{status:'ok',history:rejectedHistory()},{status:'ok',history:rejectedHistory({reason:null})},{status:'ok',history:approvedHistory({source:null,summary:{edited:null,selfApproval:null,categoriesCreated:null}})},{status:'ok',history:approvedHistory({items:[item(1,{result:resolved({revisionNo:1,before:null,currentRevisionNo:null,entryStatus:'archived'})})]})}])
  assert.equal((await harness({result}).detail()).status,200,JSON.stringify(result));
 const o=await harness({kind:'overflow',result:{status:'ok',history:overflowHistory()}}).detail();assert.equal(o.status,200);assert.equal(o.body.history.source.content,'긴 원문');
});
test('detail: database outcomes map to fixed codes',async()=>{
 for(const [result,http,code] of [[{status:'not_found'},404,'REVIEW_HISTORY_NOT_FOUND'],[{status:'too_large'},413,'REVIEW_DETAIL_TOO_LARGE'],[{status:'invalid'},503,'REVIEW_HISTORY_UNAVAILABLE']]){const r=await harness({result}).detail();assert.equal(r.status,http);assert.deepEqual(r.body,{ok:false,code});}
});
test('detail: malformed or inconsistent history fails closed and is never released',async()=>{
 const bad=[
  approvedHistory({extra:1}),approvedHistory({reviewId:uuid(2)}),approvedHistory({kind:'overflow'}),approvedHistory({result:'resolved'}),approvedHistory({requestVersion:null}),approvedHistory({reason:'x'}),approvedHistory({summary:null}),approvedHistory({summary:{edited:51,selfApproval:false,categoriesCreated:0}}),approvedHistory({summary:{edited:1,selfApproval:'no',categoriesCreated:0}}),
  approvedHistory({items:[]}),approvedHistory({items:[item(2),item(1)]}),approvedHistory({items:[item(1),item(1)]}),approvedHistory({items:[item(1,{status:'rejected'})]}),approvedHistory({items:[item(1,{result:null})]}),
  approvedHistory({items:[item(1,{result:resolved({before:{revisionNo:2,title:'a',content:'b',minimumRole:'public'}})})]}),approvedHistory({items:[item(1,{result:resolved({revisionNo:1})})]}),approvedHistory({items:[item(1,{result:resolved({minimumRole:'root'})})]}),approvedHistory({items:[item(1,{result:resolved({entryStatus:'deleted'})})]}),approvedHistory({items:[item(1,{result:resolved({extra:1})})]}),approvedHistory({items:[item(1,{result:{state:'missing'}})]}),approvedHistory({items:[item(1,{result:{state:'other',revisionNo:2}})]}),
  approvedHistory({items:[item(1,{proposedSnapshot:{n:2**60}})]}),approvedHistory({source:{messageId:uuid(21),intent:'review_overflow',content:'x'}}),approvedHistory({createdAt:'2026-12-18T01:00:00Z'}),approvedHistory({actorUserId:'root'}),
  rejectedHistory({items:[item(1,{status:'rejected'})]}),rejectedHistory({summary:{edited:0,selfApproval:false,categoriesCreated:0}}),rejectedHistory({reason:' 앞뒤 공백 '}),
 ];
 for(const history of bad){const h=harness({result:{status:'ok',history}});const r=await h.detail();assert.equal(r.status,503,JSON.stringify(history).slice(0,200));assert.equal('history' in r.body,false);assert.ok(h.events.includes('rollback'));}
 for(const history of [overflowHistory({items:[item(1)]}),overflowHistory({source:{messageId:uuid(2),intent:'review_overflow',content:'x'}}),overflowHistory({source:null}),overflowHistory({requestVersion:'1'}),overflowHistory({result:'approved'})])assert.equal((await harness({kind:'overflow',result:{status:'ok',history}}).detail()).status,503);
 for(const result of [{status:'stale'},{status:'ok'},{status:'not_found',extra:1},'ok',[]])assert.equal((await harness({result}).detail()).status,503);
});
test('legacy provisioning allowed; suspended, new provisioning, foreign runtime and denied binding stop before connecting',async()=>{
 assert.equal((await harness({state:'provisioning'}).list()).status,200);
 for(const options of [{state:'suspended'},{id:'new_client',state:'provisioning'},{foreignRuntime:true},{id:'new_client',denyBinding:true}]){for(const op of ['list','detail']){const h=harness(options);assert.equal((await h[op]()).status,409);assert.ok(!h.events.includes('connect'));}}
 for(const id of ['cheongmaek','new_client'])assert.equal((await harness({id}).list()).body.clientId,id);
});
test('root required; revocation at any point denies release',async()=>{for(const op of ['list','detail'])for(const options of [{noAuth:true},...Array.from({length:5},(_,i)=>({revokeAt:i+2}))]){const h=harness(options);const r=await h[op]();assert.equal(r.status,401);assert.equal('items' in r.body||'history' in r.body,false);}});
test('writer, history boundary or identity failure never calls the history RPCs',async()=>{for(const op of ['list','detail'])for(const options of [{writerAcl:true},{historyAcl:true},{foreignIdentity:true}]){const h=harness(options);assert.equal((await h[op]()).status,503);assert.ok(!h.events.includes('read')&&!h.events.includes('detail'));assert.ok(h.events.includes('rollback'));}});
test('read error, uncertain commits, suspension and credential rotation suppress all data',async()=>{
 for(const options of [{readError:true},{dbCommit:true},{centralCommit:true}])for(const op of ['list','detail']){const r=await harness(options)[op]();assert.deepEqual(r.body,{ok:false,code:'REVIEW_HISTORY_UNAVAILABLE'});}
 for(const options of [{suspendAfter:true},{rotate:true},{rotateAfterCommit:true}]){const r=await harness(options).list();assert.equal(r.status,409);assert.equal('items' in r.body,false);}
 const aborted=harness({abort:true});assert.equal((await aborted.list()).status,408);
});
test('origin, content type, size and JSON checked before any database work; body refuses extras and bad shapes',async()=>{
 const h=harness();
 for(const op of ['list','detail']){assert.equal((await h[op](undefined,{origin:'https://foreign.test'})).status,403);assert.equal((await h[op](undefined,{'content-type':'text/plain'})).status,415);assert.equal((await h[op](undefined,{},' '.repeat(4097))).status,413);assert.equal((await h[op](undefined,{},'{')).status,400);}
 for(const v of [listInput('proposal',{actor}),listInput('proposal',{status:'approved'}),listInput('bad'),listInput('proposal',{limit:51}),listInput('proposal',{limit:0}),listInput('proposal',{clientId:'pg_bad'}),listInput('proposal',{cursor:{decidedAt:date}}),listInput('proposal',{cursor:{decidedAt:'2026-12-18T01:00:00.123Z',eventId:uuid(1)}}),listInput('proposal',{cursor:{createdAt:date,reviewId:uuid(1)}}),listInput('proposal',{cursor:{decidedAt:date,eventId:'bad'}})])assert.equal((await h.list(v)).status,400,JSON.stringify(v));
 for(const v of [detailInput('proposal',{requestVersion:'1'}),detailInput('proposal',{actor}),detailInput('bad'),detailInput('proposal',{reviewId:'ABCDEF00-0000-4000-8000-000000000001'}),detailInput('proposal',{clientId:'Hollobiz'})])assert.equal((await h.detail(v)).status,400,JSON.stringify(v));
 assert.deepEqual(h.events,[]);
});
test('server SQL bodies match the committed migration exactly; column list equals the SQL grants; read only',()=>{
 const src=fs.readFileSync(new URL('../../app/_lib/client-conversation-writer.ts',import.meta.url),'utf8'),sql=fs.readFileSync(new URL('./knowledge-v1/26-review-history.sql',import.meta.url),'utf8');
 const constant=name=>JSON.parse(src.match(new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*");`))[1]);
 const fn=sig=>{const s=sql.indexOf(`create function ai_knowledge.${sig}(`),b=sql.indexOf('as $$',s)+5;return sql.slice(b,sql.indexOf('$$;',b));};
 assert.equal(constant('REVIEW_HISTORY_BODY'),fn('read_review_history_v1'));
 assert.equal(constant('REVIEW_HISTORY_DETAIL_BODY'),fn('read_review_history_detail_v1'));
 for(const body of [fn('read_review_history_v1'),fn('read_review_history_detail_v1')])assert.ok(!/\b(insert into|update ai_knowledge|delete from|truncate|pg_advisory|ai_billing|proposed_by|idempotency_key|correlation_id)\b/i.test(body));
 const block=src.slice(src.indexOf('const HISTORY_READ_COLUMNS = {'),src.indexOf('} as const;',src.indexOf('const HISTORY_READ_COLUMNS = {')));
 const listed=new Set();for(const t of block.matchAll(/(\w+):\[([^\]]+)\]/g))for(const c of t[2].matchAll(/"(\w+)"/g))listed.add(`${t[1]}.${c[1]}`);
 const granted=new Set();for(const m of sql.matchAll(/^grant select\(([^)]+)\) on ai_knowledge\.(\w+) to __CLIENT_ID___history_exec;$/gm))for(const c of m[1].split(','))granted.add(`${m[2]}.${c}`);
 assert.equal(granted.size,53);assert.deepEqual([...listed].sort(),[...granted].sort());
 assert.ok(!/^grant (?!select\(|execute on function|%I|usage,create)/m.test(sql.replaceAll('grant %I to %I','')),'only SELECT column grants and EXECUTE');
 // Both readers run in read-only transactions; the detail uses one repeatable-read snapshot.
 const reader=src.slice(src.indexOf('export async function readConversationReviewHistory('));
 assert.match(reader,/return parseReviewHistoryRows\(rows,request\);\n  \},true\);/);
 assert.match(reader,/return parseReviewHistoryDetailResult\(rows\[0\]\.result,request\);\n  \},true,true\);/);
});
