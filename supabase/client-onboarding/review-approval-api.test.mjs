import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
// STEP 06D-2/06D-3: mocked approval route/server path. The SQL functions themselves are verified by 24-review-approval.sql
// and 25-review-approval-edit.sql
// fixtures and a local PostgreSQL 16 run; this file covers authorization order, input and result handling.
const nativeRequire=createRequire(import.meta.url), uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(900), key=uuid(700);
const input=(extra={})=>({clientId:'hollobiz',reviewId:uuid(1),requestVersion:'9007199254740993',requestId:key,items:[{itemId:uuid(11),minimumRole:'public'},{itemId:uuid(12),minimumRole:'owner'}],...extra});
const approved={status:'ok',result:'approved',requestVersion:'9007199254740994',created:1,updated:1,categoriesCreated:1};
function harness(options={}){
 const id=options.id??'hollobiz',writer={id,project:'fixture-project',host:'fixture-host',ca:'fixture-ca',password:'fixture-secret'},events=[];let held=false,changed=false,authCalls=0;
 const postgres=opts=>{
  assert.equal(opts.username,id+'_conv_write.'+writer.project);assert.equal(opts.ssl.rejectUnauthorized,true);assert.ok(held);events.push('connect');let open=false;
  const sql=async(parts,...args)=>{const q=parts.join('?').trim();assert.ok(held);
   if(q==='begin isolation level read committed'){assert.ok(!open);open=true;events.push('begin');return [];}
   assert.ok(open);
   if(q==='commit'){events.push('db-commit');if(options.dbCommit)throw Error('private db error');open=false;return [];}
   if(q==='rollback'){events.push('rollback');open=false;return [];}
   if(q.startsWith('set local '))return [];
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:!options.writerAcl}];
   if(q.includes('conversation_writer_identity_v1() as client_id'))return [{client_id:options.foreignIdentity?'foreign':id}];
   if(q.startsWith('select exists')&&q.includes('p.prosrc=?')){events.push('approval-acl');assert.ok(q.includes("approve_review_v2(text,uuid,bigint,uuid,uuid,jsonb)")&&q.includes('review_approval_once_idx')&&q.includes('learning_search_tokens_v1'));assert.ok(args.some(v=>typeof v==='string'&&v.includes(`p_client is distinct from '${id}'`)&&v.includes("'review.proposal.approve'")));const grants=args.find(v=>typeof v==='string'&&v.startsWith('["'));assert.ok(JSON.parse(grants).includes('knowledge_revisions.content.insert')&&!JSON.parse(grants).some(g=>/delete|conversation|^attribute|^knowledge_relations|^relation/.test(g)));return [{allowed:!options.approvalAcl}];}
   if(q.includes('select ai_knowledge.approve_review_v2(')){events.push('approve');const v=options.input??input();assert.deepEqual(args,[id,v.reviewId,v.requestVersion,actor,v.requestId,JSON.stringify(v.items)]);if(options.approveError)throw Error('private db error');if(options.abort)options.controller.abort();return [{result:options.result??approved}];}
   throw Error('unexpected SQL');
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const stubs={
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{assert.equal(client,id);assert.ok(!held);held=true;events.push('lock');try{const result=await work(async(parts,...args)=>{const q=parts.join('?');assert.equal(args[0],id);assert.equal(args[1],actor);if(q.includes("client_runtime_state_v1")){return [{status:options.state??'active'}];}assert.ok(q.includes('authorize_new_client_budget_v1'));return [{allowed:!options.denyBinding}];});if(options.centralCommit)throw Error('private central error');events.push('central-commit');return result;}finally{held=false;}}},
  'client-budget-input':{isBudgetClient:v=>['hollobiz','cheongmaek'].includes(v)},
  'new-client-runtime':{resolveNewClientRuntime:()=>({...writer,project:options.foreignRuntime?'foreign':writer.project,model:'fixture-model'})},'new-client-binding':{runtimeFingerprint:()=>'fingerprint'},
  'client-infrastructure':{getClientSupabaseConfig:()=>({url:`https://${options.foreignRuntime?'foreign':writer.project}.supabase.co`})},
  'admin-supabase-auth':{createAdminSupabaseClient:async()=>({}),getAdminSession:async()=>{authCalls++;return options.noAuth||options.revokeAt&&authCalls>=options.revokeAt?null:{user:{id:actor}};}},'supabase-auth-config':{getSupabaseAuthConfig:()=>({origin:'https://example.test'})},
 };
 const modules=new Map();
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='route'?'../../app/api/admin/review-approval/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import');})(),mod,mod.exports);
  if(name==='client-conversation-writer')mod.exports.resolveConversationWriter=()=>changed?{...writer,password:'rotated'}:writer;
  return mod.exports;
 }
 options.controller=new AbortController();
 const run=async(v=options.input??input({clientId:id}),headers={},raw)=>{
  const req=new Request('https://example.test/api/admin/review-approval',{method:'POST',headers:{origin:'https://example.test','content-type':'application/json',...headers},body:raw??JSON.stringify(v),signal:options.controller.signal});const res=await load('route').POST(req);assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};
 };
 return {run,events};
}
test('approve: root, gate, write transaction, boundary check, one RPC call, commit order',async()=>{const h=harness();const r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',reviewId:uuid(1),result:'approved',requestVersion:'9007199254740994',created:1,updated:1,categoriesCreated:1});assert.deepEqual(h.events,['lock','connect','begin','approval-acl','approve','db-commit','central-commit']);});
test('same requestId replay is reported as already done',async()=>{const r=await harness({result:{status:'ok',result:'already_done'}}).run();assert.equal(r.status,200);assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',reviewId:uuid(1),result:'already_done',requestVersion:null,created:null,updated:null,categoriesCreated:null});});
test('database outcomes map to fixed codes with only a reason and item ID',async()=>{
 for(const [result,http,body] of [[{status:'not_found'},404,{ok:false,code:'REVIEW_NOT_FOUND'}],[{status:'closed'},409,{ok:false,code:'REVIEW_ALREADY_DECIDED'}],[{status:'too_large'},413,{ok:false,code:'REVIEW_DECISION_TOO_LARGE'}],[{status:'invalid'},422,{ok:false,code:'REVIEW_DECISION_REJECTED'}],[{status:'stale',reason:'version'},409,{ok:false,code:'REVIEW_VERSION_CHANGED'}],
  [{status:'stale',reason:'duplicate',itemId:uuid(12)},409,{ok:false,code:'REVIEW_APPROVAL_STALE',reason:'duplicate',itemId:uuid(12)}],[{status:'stale',reason:'knowledge_changed',itemId:uuid(11)},409,{ok:false,code:'REVIEW_APPROVAL_STALE',reason:'knowledge_changed',itemId:uuid(11)}],[{status:'not_approvable',reason:'uncertain',itemId:uuid(11)},422,{ok:false,code:'REVIEW_NOT_APPROVABLE',reason:'uncertain',itemId:uuid(11)}]]){
  const h=harness({result});const r=await h.run();assert.equal(r.status,http);assert.deepEqual(r.body,body);assert.ok(h.events.includes('db-commit'));}
});
test('malformed or mismatched results fail closed and roll back',async()=>{for(const result of [{...approved,requestVersion:'9007199254740993'},{...approved,created:2},{...approved,created:1,updated:0},{...approved,categoriesCreated:2},{...approved,extra:1},{status:'ok',result:'rejected',requestVersion:'9007199254740994'},{status:'stale',reason:'duplicate',itemId:uuid(99)},{status:'stale',reason:'other',itemId:uuid(11)},{status:'stale',reason:'version',itemId:uuid(11)},{status:'not_approvable',reason:'kind'},{status:'weird'},'ok',[]]){const h=harness({result});const r=await h.run();assert.equal(r.status,503,JSON.stringify(result));assert.deepEqual(r.body,{ok:false,code:'REVIEW_APPROVAL_UNAVAILABLE'});assert.ok(h.events.includes('rollback'));assert.ok(!h.events.includes('db-commit'));}});
test('legacy provisioning allowed, suspended and new provisioning denied before connecting',async()=>{assert.equal((await harness({state:'provisioning'}).run()).status,200);for(const options of [{state:'suspended'},{id:'new_client',state:'provisioning'},{foreignRuntime:true},{id:'new_client',denyBinding:true}]){const h=harness(options);assert.equal((await h.run()).status,409);assert.ok(!h.events.includes('connect'));}});
test('root required and revocation before the write denies without calling the RPC',async()=>{for(const options of [{noAuth:true},{revokeAt:2},{revokeAt:3},{revokeAt:4}]){const h=harness(options);const r=await h.run();assert.equal(r.status,401);assert.ok(!h.events.includes('approve'));}});
test('writer, approval boundary or identity failure never calls the RPC',async()=>{for(const options of [{writerAcl:true},{approvalAcl:true},{foreignIdentity:true}]){const h=harness(options);assert.equal((await h.run()).status,503);assert.ok(!h.events.includes('approve'));assert.ok(h.events.includes('rollback'));}});
test('an abort after the RPC still commits and reports the outcome',async()=>{const h=harness({abort:true});const r=await h.run();assert.equal(r.status,200);assert.ok(h.events.includes('db-commit'));});
test('database error rolls back and reports unavailable',async()=>{const h=harness({approveError:true});const r=await h.run();assert.equal(r.status,503);assert.deepEqual(r.body,{ok:false,code:'REVIEW_APPROVAL_UNAVAILABLE'});assert.ok(h.events.includes('rollback'));});
test('origin, content type, size and JSON checked before any database work',async()=>{const h=harness();assert.equal((await h.run(input(),{origin:'https://foreign.test'})).status,403);assert.equal((await h.run(input(),{'content-type':'text/plain'})).status,415);assert.equal((await h.run(input(),{},' '.repeat(131073))).status,413);assert.equal((await h.run(input(),{},'{')).status,400);assert.deepEqual(h.events,[]);});
test('body refuses actor, status, content, roles outside the four, duplicates and bad shapes',async()=>{const h=harness();
 const items=n=>Array.from({length:n},(_,i)=>({itemId:uuid(100+i),minimumRole:'owner'}));
 for(const v of [input({actor}),input({status:'approved'}),input({decision:'approve'}),input({kind:'proposal'}),input({reason:null}),input({requestId:'bad'}),input({reviewId:'bad'}),input({requestVersion:null}),input({requestVersion:'0'}),input({requestVersion:9}),input({items:[]}),input({items:items(51)}),input({items:[{itemId:uuid(11),minimumRole:'root'}]}),input({items:[{itemId:uuid(11),minimumRole:'platform_admin'}]}),input({items:[{itemId:uuid(11),minimumRole:'public',content:'x'}]}),input({items:[{itemId:uuid(11),minimumRole:'public'},{itemId:uuid(11),minimumRole:'owner'}]}),input({items:[{itemId:'ABCDEF00-0000-4000-8000-000000000011',minimumRole:'public'}]}),input({items:{}}),input({clientId:'Hollobiz'})]){const r=await h.run(v);assert.equal(r.status,400,JSON.stringify(v));}
 assert.deepEqual(h.events,[]);
 const many={...input(),items:items(50)};assert.equal((await harness({input:many,result:{...approved,created:50,updated:0}}).run(many)).status,200);
});
test('server SQL body matches the committed migration exactly and grants list is closed',()=>{const src=fs.readFileSync(new URL('../../app/_lib/client-conversation-writer.ts',import.meta.url),'utf8'),sql=fs.readFileSync(new URL('./knowledge-v1/24-review-approval.sql',import.meta.url),'utf8');
 const constant=name=>JSON.parse(src.match(new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*");`))[1]);
 const sql25=fs.readFileSync(new URL('./knowledge-v1/25-review-approval-edit.sql',import.meta.url),'utf8');
 const fn25=sig=>{const s=sql25.indexOf(`create function ai_knowledge.${sig}(`),b=sql25.indexOf('as $$',s)+5;return sql25.slice(b,sql25.indexOf('$$;',b));};
 assert.equal(constant('REVIEW_APPROVAL_BODY'),fn25('approve_review_v2'));
 // v2 is v1 plus the edit path: same lock, isolation, writes and audit action.
 assert.ok(fn25('approve_review_v2').includes("'review.proposal.approve'")&&!/approve_review_v1/.test(src.replace(/\/\/.*$/gm,'')));
 const body=fn25('approve_review_v2');
 assert.ok(!/delete from|truncate|knowledge_relations|attribute_definitions|attribute_revisions|ai_billing|conversation_messages/i.test(body));
 assert.match(body,/pg_advisory_xact_lock\(hashtextextended\('ai_knowledge:learning-mutation:v1:'\|\|p_client,0\)\)/);
 assert.match(body,/current_setting\('transaction_isolation'\)<>'read committed'/);
 // Every SQL grant to the executor appears in the server's closed list and vice versa.
 const listed=new Set();for(const m of src.matchAll(/(select|update|insert): \{([^}]+)\}/g))for(const t of m[2].matchAll(/(\w+):\[([^\]]+)\]/g))for(const c of t[2].matchAll(/"(\w+)"/g))listed.add(`${t[1]}.${c[1]}.${m[1]}`);
 const granted=new Set();for(const m of sql.matchAll(/^grant (select|update|insert)\(([^)]+)\) on ai_knowledge\.(\w+) to __CLIENT_ID___approve_exec;$/gm))for(const c of m[2].split(','))granted.add(`${m[3]}.${c}.${m[1]}`);
 assert.ok(granted.size>40);assert.deepEqual([...listed].sort(),[...granted].sort());
});

test('edits: exact shape, explicit action, code-point bounds; sent to the RPC unchanged',async()=>{
 const edit=(o={})=>({content:'평일 오전 10시 진료',action:'update',target:{entryId:uuid(8),revisionNo:2},categoryName:null,...o});
 const withEdit=e=>input({items:[{itemId:uuid(11),minimumRole:'public',edit:e},{itemId:uuid(12),minimumRole:'owner'}]});
 const h=harness();
 for(const e of [{...edit(),extra:1},{content:'x',action:'update',target:{entryId:uuid(8),revisionNo:2}},edit({content:''}),edit({content:'  \n'}),edit({content:'가'.repeat(501)}),edit({content:1}),edit({action:'archive'}),edit({target:null}),edit({target:{entryId:uuid(8)}}),edit({target:{entryId:uuid(8),revisionNo:0}}),edit({target:{entryId:uuid(8),revisionNo:1.5}}),edit({target:{entryId:'ABCDEF00-0000-4000-8000-000000000011',revisionNo:1}}),edit({categoryName:'이름'}),edit({action:'new'}),edit({action:'new',target:null,categoryName:' '}),edit({action:'new',target:null,categoryName:'가'.repeat(201)}),null,'edit'])
  assert.equal((await h.run(withEdit(e))).status,400,JSON.stringify(e));
 assert.deepEqual(h.events,[]);
 for(const e of [edit(),edit({action:'new',target:null}),edit({action:'new',target:null,categoryName:'휴진 안내'}),edit({content:'😀'.repeat(500)})]){
  const v=withEdit(e),r=await harness({input:v}).run(v);assert.equal(r.status,200,JSON.stringify(e));
 }
 // 50 items with 500-character edits stay within the route and RPC bounds.
 const big=input({items:Array.from({length:50},(_,i)=>({itemId:uuid(100+i),minimumRole:'owner',edit:edit({content:'가'.repeat(500)})}))});
 {const r=await harness({input:big,result:{...approved,created:0,updated:50,categoriesCreated:0}}).run(big);assert.equal(r.status,200,JSON.stringify(r.body));}
 assert.ok(Buffer.byteLength(JSON.stringify(big.items))<98304);
});
test('edit-specific refusal maps to a fixed code with the item id',async()=>{
 const r=await harness({result:{status:'not_approvable',reason:'edit',itemId:uuid(11)}}).run();
 assert.equal(r.status,422);assert.deepEqual(r.body,{ok:false,code:'REVIEW_NOT_APPROVABLE',reason:'edit',itemId:uuid(11)});
});
