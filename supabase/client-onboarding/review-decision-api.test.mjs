import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
// STEP 06D-1: mocked route/server path. The SQL function itself is verified by 23-review-decision.sql
// fixtures and a local PostgreSQL 16 run; this file covers authorization order, input and result handling.
const nativeRequire=createRequire(import.meta.url), uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(900), key=uuid(700);
const input=(kind='proposal',extra={})=>({clientId:'hollobiz',kind,reviewId:uuid(1),requestVersion:kind==='proposal'?'9007199254740993':null,requestId:key,reason:null,...extra});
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
   if(q.startsWith('select exists')&&q.includes('p.prosrc=?')){events.push('decision-acl');assert.ok(q.includes("decide_review_v1(text,text,uuid,bigint,uuid,uuid,text)")&&q.includes('review_decision_once_idx'));assert.ok(args.some(v=>typeof v==='string'&&v.includes(`p_client is distinct from '${id}'`)&&v.includes("'review.proposal.reject'")));return [{allowed:!options.decisionAcl}];}
   if(q.includes('select ai_knowledge.decide_review_v1(')){events.push('decide');const v=options.input??input(options.kind);assert.deepEqual(args,[id,v.kind,v.reviewId,v.requestVersion,actor,v.requestId,v.reason]);if(options.decideError)throw Error('private db error');if(options.abort)options.controller.abort();return [{result:options.result??(v.kind==='proposal'?{status:'ok',result:'rejected',requestVersion:'9007199254740994'}:{status:'ok',result:'resolved'})}];}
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
  const file=name==='route'?'../../app/api/admin/review-decision/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import');})(),mod,mod.exports);
  if(name==='client-conversation-writer')mod.exports.resolveConversationWriter=()=>changed?{...writer,password:'rotated'}:writer;
  return mod.exports;
 }
 options.controller=new AbortController();
 const run=async(v=options.input??input(options.kind,{clientId:id}),headers={},raw)=>{
  const req=new Request('https://example.test/api/admin/review-decision',{method:'POST',headers:{origin:'https://example.test','content-type':'application/json',...headers},body:raw??JSON.stringify(v),signal:options.controller.signal});const res=await load('route').POST(req);assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};
 };
 return {run,events};
}
test('proposal reject: root, gate, write transaction, boundary check, one RPC call, commit order',async()=>{const h=harness();const r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',kind:'proposal',reviewId:uuid(1),result:'rejected',requestVersion:'9007199254740994'});assert.deepEqual(h.events,['lock','connect','begin','decision-acl','decide','db-commit','central-commit']);});
test('reject passes the trimmed optional reason exactly; actor comes only from the session',async()=>{const v=input('proposal',{reason:'중복 제안입니다.\n근거 부족'});const h=harness({input:v});assert.equal((await h.run(v)).status,200);});
test('overflow resolve has null version and reason',async()=>{const h=harness({kind:'overflow',input:input('overflow')});const r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',kind:'overflow',reviewId:uuid(1),result:'resolved',requestVersion:null});});
test('same requestId replay is reported as already done',async()=>{const r=await harness({result:{status:'ok',result:'already_done'}}).run();assert.equal(r.status,200);assert.equal(r.body.result,'already_done');});
test('database outcomes map to fixed codes; nothing else leaks',async()=>{for(const [status,code,http] of [['not_found','REVIEW_NOT_FOUND',404],['stale','REVIEW_VERSION_CHANGED',409],['closed','REVIEW_ALREADY_DECIDED',409],['too_large','REVIEW_DECISION_TOO_LARGE',413],['invalid','REVIEW_DECISION_REJECTED',422]]){const r=await harness({result:{status}}).run();assert.equal(r.status,http);assert.deepEqual(r.body,{ok:false,code});}});
test('malformed or mismatched results fail closed and roll back',async()=>{for(const result of [{status:'ok',result:'rejected',requestVersion:'9007199254740993'},{status:'ok',result:'rejected'},{status:'ok',result:'resolved'},{status:'ok',result:'approved'},{status:'ok',result:'already_done',extra:1},{status:'weird'},'ok',[]]){const h=harness({result});const r=await h.run();assert.equal(r.status,503,JSON.stringify(result));assert.ok(h.events.includes('rollback'));}});
test('overflow cannot report a proposal rejection',async()=>{const r=await harness({kind:'overflow',input:input('overflow'),result:{status:'ok',result:'rejected',requestVersion:'2'}}).run();assert.equal(r.status,503);});
test('legacy provisioning allowed, suspended and new provisioning denied before connecting',async()=>{assert.equal((await harness({state:'provisioning'}).run()).status,200);for(const options of [{state:'suspended'},{id:'new_client',state:'provisioning'},{foreignRuntime:true},{id:'new_client',denyBinding:true}]){const h=harness(options);assert.equal((await h.run()).status,409);assert.ok(!h.events.includes('connect'));}});
test('root required and revocation before the write denies without calling the RPC',async()=>{for(const options of [{noAuth:true},{revokeAt:2},{revokeAt:3},{revokeAt:4}]){const h=harness(options);const r=await h.run();assert.equal(r.status,401);assert.ok(!h.events.includes('decide'));}});
test('writer, decision boundary or identity failure never calls the RPC',async()=>{for(const options of [{writerAcl:true},{decisionAcl:true},{foreignIdentity:true}]){const h=harness(options);assert.equal((await h.run()).status,503);assert.ok(!h.events.includes('decide'));assert.ok(h.events.includes('rollback'));}});
test('an abort after the RPC still commits and reports the outcome',async()=>{const h=harness({abort:true});const r=await h.run();assert.equal(r.status,200);assert.ok(h.events.includes('db-commit'));});
test('database error rolls back and reports unavailable',async()=>{const h=harness({decideError:true});const r=await h.run();assert.equal(r.status,503);assert.deepEqual(r.body,{ok:false,code:'REVIEW_DECISION_UNAVAILABLE'});assert.ok(h.events.includes('rollback'));});
test('origin, content type, size and JSON checked before any database work',async()=>{const h=harness();assert.equal((await h.run(input(),{origin:'https://foreign.test'})).status,403);assert.equal((await h.run(input(),{'content-type':'text/plain'})).status,415);assert.equal((await h.run(input(),{},' '.repeat(4097))).status,413);assert.equal((await h.run(input(),{},'{')).status,400);assert.deepEqual(h.events,[]);});
test('body refuses actor/role/decision extras, approve, bad ids, versions and reasons',async()=>{const h=harness();for(const v of [input('proposal',{actor}),input('proposal',{role:'owner'}),input('proposal',{decision:'approve'}),input('approve'),input('proposal',{requestId:'bad'}),input('proposal',{reviewId:'bad'}),input('proposal',{requestVersion:null}),input('proposal',{requestVersion:'0'}),input('proposal',{requestVersion:'9223372036854775808'}),input('overflow',{requestVersion:'1'}),input('overflow',{reason:'x'}),input('proposal',{reason:''}),input('proposal',{reason:' x'}),input('proposal',{reason:'a\tb'}),input('proposal',{reason:'x'.repeat(501)}),input('proposal',{reason:'\ud800'}),input('proposal',{clientId:'pg_bad'})])assert.equal((await h.run(v)).status,400,JSON.stringify(v));assert.deepEqual(h.events,[]);});
test('reason accepts exactly 500 characters, including non-BMP characters',async()=>{for(const reason of ['x'.repeat(500),'😀'.repeat(500)]){const v=input('proposal',{reason});assert.equal((await harness({input:v}).run(v)).status,200);}});
test('server SQL bodies match the committed migration exactly',()=>{const src=fs.readFileSync(new URL('../../app/_lib/client-conversation-writer.ts',import.meta.url),'utf8'),sql=fs.readFileSync(new URL('./knowledge-v1/23-review-decision.sql',import.meta.url),'utf8');
 const constant=name=>JSON.parse(src.match(new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*");`))[1]);
 const fn=sig=>{const s=sql.indexOf(`create function ai_knowledge.${sig}(`),b=sql.indexOf('as $$',s)+5;return sql.slice(b,sql.indexOf('$$;',b));};
 assert.equal(constant('REVIEW_DECISION_BODY'),fn('decide_review_v1'));assert.equal(constant('REVIEW_QUEUE_BODY'),fn('read_review_queue_v2'));
 assert.ok(!/approve|knowledge_entries|knowledge_revisions|delete from/i.test(fn('decide_review_v1').replace(/'review\.[a-z.]+'/g,'')));
});
