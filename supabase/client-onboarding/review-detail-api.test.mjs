import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url), uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(900), date='2026-12-17T01:00:00.123456Z';
const version='9007199254740993';
const item=(n=1)=>({itemId:uuid(n),targetType:'entry',targetId:uuid(99),operation:'update',baseRevisionNo:2,beforeSnapshot:{content:'old'},proposedSnapshot:{format:'learning_fact_v3',fact:{evidence:'평일 오전 9시'},comparison:{kind:'update'}},proposedMinimumRole:'owner',requiredApprovalRole:'owner',status:'conflict'});
const input=(kind='proposal',extra={})=>({clientId:'hollobiz',kind,reviewId:uuid(30),requestVersion:kind==='overflow'?null:version,...extra});
const result=(kind='proposal',extra={})=>({status:'ok',detail:{kind,reviewId:uuid(30),conversationId:uuid(20),reviewStatus:kind==='overflow'?'review_overflow':'conflict',requestVersion:kind==='overflow'?null:version,createdAt:date,source:{messageId:uuid(kind==='overflow'?30:21),intent:kind==='overflow'?'review_overflow':'learning',content:'평일 오전 9시'},items:kind==='overflow'?[]:[item()],...extra}});
function harness(options={}){
 const id=options.id??'hollobiz',writer={id,project:'fixture-project',host:'fixture-host',ca:'fixture-ca',password:'fixture-secret'},events=[],controller=new AbortController();let held=false,changed=false,authCalls=0,gateCalls=0;
 const postgres=opts=>{
  assert.equal(opts.username,id+'_conv_write.'+writer.project);assert.equal(opts.ssl.rejectUnauthorized,true);assert.ok(held);events.push('connect');let open=false;
  const sql=async(parts,...args)=>{const q=parts.join('?').trim();assert.ok(held);
   if(q==='begin read only'){assert.ok(!open);open=true;events.push('begin');return [];}
   assert.ok(open);
   if(q==='commit'){events.push('db-commit');if(options.dbCommit)throw Error('private db error');open=false;return [];}
   if(q==='rollback'){events.push('rollback');open=false;return [];}
   if(q.startsWith('set local '))return [];
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:!options.writerAcl}];
   if(q.includes('conversation_writer_identity_v1() as client_id'))return [{client_id:options.foreignIdentity?'foreign':id}];
   if(q.startsWith('select exists')&&q.includes('p.prosrc=?')){events.push('review-acl');assert.ok(args.some(v=>typeof v==='string'&&v.includes(`p_client is distinct from '${id}'`)));assert.ok(q.includes('review_detail_read')&&q.includes('has_column_privilege')&&q.includes('read_review_detail_v1')); return [{allowed:!options.reviewAcl}];}
   if(q.startsWith('select ai_knowledge.read_review_detail_v1(')){events.push('read');assert.ok(q.includes('::bigint'));assert.deepEqual(args,[id,options.kind??'proposal',uuid(30),options.kind==='overflow'?null:version]);if(options.readError)throw Error('private db error');if(options.rotate)changed=true;if(options.abort)controller.abort();return options.rows??[{result:options.result??result(options.kind)}];}

   throw Error('unexpected SQL');
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const stubs={
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{assert.equal(client,id);assert.ok(!held);held=true;events.push('lock');try{const result=await work(async(parts,...args)=>{const q=parts.join('?');assert.equal(args[0],id);assert.equal(args[1],actor);if(q.includes('client_runtime_state_v1')){gateCalls++;return [{status:options.suspendAfter&&gateCalls>1?'suspended':options.state??'active'}];}assert.ok(q.includes('authorize_new_client_budget_v1'));return [{allowed:!options.denyBinding}];});if(options.centralCommit)throw Error('private central error');events.push('central-commit');if(options.rotateAfterCommit)changed=true;return result;}finally{held=false;}}},
  'client-budget-input':{isBudgetClient:v=>['hollobiz','cheongmaek'].includes(v)},
  'new-client-runtime':{resolveNewClientRuntime:()=>({...writer,project:options.foreignRuntime?'foreign':writer.project,model:'fixture-model'})},'new-client-binding':{runtimeFingerprint:()=>options.fingerprintMissing?null:'fingerprint'},
  'client-infrastructure':{getClientSupabaseConfig:()=>({url:`https://${options.foreignRuntime?'foreign':writer.project}.supabase.co`})},
  'admin-supabase-auth':{createAdminSupabaseClient:async()=>({}),getAdminSession:async()=>{authCalls++;return options.noAuth||options.revokeAt&&authCalls>=options.revokeAt?null:{user:{id:actor}};}},'supabase-auth-config':{getSupabaseAuthConfig:()=>({origin:'https://example.test'})},
 };
 const modules=new Map();
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='route'?'../../app/api/admin/review-detail/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import');})(),mod,mod.exports);
  if(name==='client-conversation-writer')mod.exports.resolveConversationWriter=()=>changed?{...writer,password:'rotated'}:writer;
  return mod.exports;
 }
 // The resolver itself is separately covered by existing tests and real diagnostic.
 const run=async(v=input(options.kind,{clientId:id}),headers={},raw)=>{
  const req=new Request('https://example.test/api/admin/review-detail',{method:'POST',headers:{origin:'https://example.test','content-type':'application/json',...headers},body:raw??JSON.stringify(v),signal:controller.signal});const res=await load('route').POST(req);assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};
 };
 return {load,run,events,controller};
}
test('selected proposal, exact bigint version and explicitly unloaded current comparison',async()=>{const h=harness(),r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',detail:result().detail,currentComparison:'not_loaded'});assert.deepEqual(h.events,['lock','connect','begin','review-acl','read','db-commit','central-commit']);});
test('overflow has source identity, null version, no proposed items',async()=>{const h=harness({kind:'overflow'}),r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.body.detail,result('overflow').detail);});
test('manual source can be absent and all 50 selected items are preserved',async()=>{const d=result('proposal',{conversationId:null,source:null,items:Array.from({length:50},(_,i)=>item(i+1))});const r=await harness({result:d}).run();assert.equal(r.status,200);assert.deepEqual(r.body.detail,d.detail);});
test('status-only failures map to safe HTTP errors, no detail',async()=>{for(const [status,http,code] of [['not_found',404,'REVIEW_NOT_FOUND'],['stale',409,'REVIEW_VERSION_CHANGED'],['too_large',413,'REVIEW_DETAIL_TOO_LARGE'],['invalid',503,'REVIEW_DETAIL_UNAVAILABLE']]){const h=harness({result:{status}}),r=await h.run();assert.equal(r.status,http);assert.deepEqual(r.body,{ok:false,code});assert.ok(h.events.includes('central-commit'));}});
test('failure envelope cannot contain source, extra detail or unknown status',async()=>{for(const d of [{status:'not_found',detail:result().detail},{status:'other'},null]){const h=harness({rows:[{result:d}]});assert.equal((await h.run()).status,503);assert.ok(h.events.includes('rollback'));}});
test('bad or different kind, ID, version, timestamp, closed request and extra columns fail closed',async()=>{for(const d of [{kind:'overflow'},{reviewId:uuid(31)},{requestVersion:1},{requestVersion:'2'},{createdAt:'2026-02-30T00:00:00.123456Z'},{reviewStatus:'approved'},{actor:'private'}]){const h=harness({result:result('proposal',d)}),r=await h.run();assert.equal(r.status,503);assert.ok(!('detail' in r.body));assert.ok(h.events.includes('rollback'));}});
test('proposal source must be user intent and bound to a conversation',async()=>{for(const d of [{conversationId:null},{source:{...result().detail.source,intent:'review_overflow'}},{source:{...result().detail.source,intent:'assistant'}},{source:{...result().detail.source,billingId:uuid(8)}}])assert.equal((await harness({result:result('proposal',d)}).run()).status,503);});
test('overflow cannot acquire a proposal or a different source identity',async()=>{for(const d of [{source:null},{source:{...result('overflow').detail.source,messageId:uuid(31)}},{items:[item()]},{requestVersion:version}])assert.equal((await harness({kind:'overflow',result:result('overflow',d)}).run()).status,503);});
test('malformed or excessive item arrays and unknown operations/roles denied',async()=>{for(const items of [[],[item(1),item(1)],[item(2),item(1)],Array.from({length:51},(_,i)=>item(i+1)),[{...item(),operation:'delete'}],[{...item(),targetId:null}],[{...item(),baseRevisionNo:0}],[{...item(),requiredApprovalRole:'public'}],[{...item(),proposedSnapshot:[]}],[{...item(),cost:10}]])assert.equal((await harness({result:result('proposal',{items})}).run()).status,503);});
test('oversized source, snapshot, unsafe number and deep JSON fail closed',async()=>{const nested=Array.from({length:34}).reduce(x=>({next:x}),{});for(const d of [{source:{...result().detail.source,content:'가'.repeat(21846)}},{items:[{...item(),proposedSnapshot:{content:'x'.repeat(196609)}}]},{items:[{...item(),proposedSnapshot:{value:9007199254740992}}]},{items:[{...item(),proposedSnapshot:nested}]}])assert.equal((await harness({result:result('proposal',d)}).run()).status,503);});
test('missing or multiple result rows fail closed',async()=>{for(const rows of [[],[{result:result()},{result:result()}]])assert.equal((await harness({rows}).run()).status,503);});
test('invalid input, version, role extras and tenant rejected before DB',async()=>{const h=harness();for(const v of [input('bad'),input('proposal',{role:'owner'}),input('proposal',{actor}),input('proposal',{clientId:'pg_bad'}),input('proposal',{requestVersion:1}),input('proposal',{requestVersion:'9223372036854775808'}),input('proposal',{reviewId:'bad'}),input('overflow',{requestVersion:'1'})])assert.equal((await h.run(v)).status,400);assert.deepEqual(h.events,[]);});
test('same-origin body and UTF-8 size guard',async()=>{const h=harness();assert.equal((await h.run(input(),{origin:'https://foreign.test'})).status,403);assert.equal((await h.run(input(),{'content-type':'text/plain'})).status,415);assert.equal((await h.run(input(),{},' '.repeat(4097))).status,413);assert.equal((await h.run(input(),{},'{')).status,400);assert.deepEqual(h.events,[]);});
test('root revocation at every boundary suppresses detail and negative results',async()=>{for(const options of [{noAuth:true},...Array.from({length:5},(_,i)=>({revokeAt:i+2}))]){const r=await harness(options).run();assert.equal(r.status,401);assert.equal('detail' in r.body,false);}});
test('other tenant and new tenant runtime, suspension and incorrect binding',async()=>{for(const id of ['cheongmaek','new_client'])assert.equal((await harness({id}).run()).body.clientId,id);for(const options of [{state:'suspended'},{id:'new_client',state:'provisioning'},{foreignRuntime:true},{id:'new_client',denyBinding:true},{id:'new_client',fingerprintMissing:true}]){const h=harness(options);assert.equal((await h.run()).status,409);assert.ok(!h.events.includes('connect'));}});
test('writer and detail ACL or identity failure never calls detail RPC',async()=>{for(const options of [{writerAcl:true},{reviewAcl:true},{foreignIdentity:true}]){const h=harness(options);assert.equal((await h.run()).status,503);assert.ok(!h.events.includes('read'));assert.ok(h.events.includes('rollback'));}});
test('read and both uncertain commits suppress all detail',async()=>{for(const options of [{readError:true},{dbCommit:true},{centralCommit:true}]){const r=await harness(options).run();assert.deepEqual(r.body,{ok:false,code:'REVIEW_DETAIL_UNAVAILABLE'});assert.equal(r.status,503);}});
test('suspension, credential rotation during read or after commit deny release',async()=>{for(const options of [{suspendAfter:true},{rotate:true},{rotateAfterCommit:true}]){const r=await harness(options).run();assert.equal(r.status,409);assert.equal('detail' in r.body,false);}});
test('abort before admission or during read suppresses all detail',async()=>{const h=harness({abort:true});assert.equal((await h.run()).status,408);const before=harness();before.controller.abort();assert.equal((await before.run()).status,408);assert.deepEqual(before.events,[]);});
test('complete envelope byte cap covers source plus snapshots and metadata',async()=>{const d=result('proposal',{source:{...result().detail.source,content:'x'.repeat(65536)},items:[{...item(),beforeSnapshot:null,proposedSnapshot:{content:'x'.repeat(196500)}}]});assert.ok(Buffer.byteLength(JSON.stringify(d))>262144);assert.equal((await harness({result:d}).run()).status,503);});
test('malformed Unicode and NUL in source or opaque snapshot are denied',async()=>{for(const d of [{source:{...result().detail.source,content:'\ud800'}},{source:{...result().detail.source,content:'\0'}},{items:[{...item(),proposedSnapshot:{content:'\udfff'}}]}])assert.equal((await harness({result:result('proposal',d)}).run()).status,503);});
test('direct reader rejects foreign input before connect and negative status cannot escape revocation',async()=>{const h=harness();const w=h.load('client-conversation-writer');await assert.rejects(()=>w.readConversationReviewDetail(w.resolveConversationWriter('hollobiz'),input('proposal',{clientId:'cheongmaek'}),h.controller.signal),/REVIEW_DETAIL_INVALID_INPUT/);assert.deepEqual(h.events,[]);const r=await harness({result:{status:'stale'},revokeAt:6}).run();assert.deepEqual(r.body,{ok:false,code:'UNAUTHORIZED'});assert.equal(r.status,401);});
