import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url), uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(900), date='2026-12-17T01:00:00.123456Z';
const row=(n=1,kind='proposal',time=date)=>({review_id:uuid(n),conversation_id:uuid(20),source_message_id:kind==='overflow'?uuid(n):uuid(21),review_status:kind==='overflow'?'review_overflow':'draft',request_version:kind==='overflow'?null:'9007199254740993',created_at:time});
const input=(kind='proposal',extra={})=>({clientId:'hollobiz',kind,limit:2,cursor:null,...extra});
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
   if(q.startsWith('select exists')&&q.includes('p.prosrc=?')){events.push('review-acl');assert.ok(args.some(v=>typeof v==='string'&&v.includes(`p_client is distinct from '${id}'`)));return [{allowed:!options.reviewAcl}];}
   if(q.includes('from ai_knowledge.read_review_queue_v1(')){events.push('read');assert.ok(q.includes('request_version::text')&&q.includes('SS.US')&&q.includes('order by q.created_at desc,q.review_id desc'));assert.deepEqual(args,[id,options.kind??'proposal',options.cursor?.createdAt??null,options.cursor?.reviewId??null,options.limit??2]);if(options.readError)throw Error('private db error');if(options.rotate)changed=true;if(options.abort)controller.abort();return options.rows??[row(2,options.kind),row(1,options.kind)];}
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
  const file=name==='route'?'../../app/api/admin/review-queue/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import');})(),mod,mod.exports);
  if(name==='client-conversation-writer')mod.exports.resolveConversationWriter=()=>changed?{...writer,password:'rotated'}:writer;
  return mod.exports;
 }
 // The resolver itself is separately covered by existing tests and real diagnostic.
 const run=async(v=input(options.kind,{clientId:id,cursor:options.cursor??null,limit:options.limit??2}),headers={},raw)=>{
  const req=new Request('https://example.test/api/admin/review-queue',{method:'POST',headers:{origin:'https://example.test','content-type':'application/json',...headers},body:raw??JSON.stringify(v),signal:controller.signal});const res=await load('route').POST(req);assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};
 };
 return {load,run,events,controller};
}
test('proposal metadata only, exact decimal version and microsecond cursor',async()=>{const h=harness(),r=await h.run();assert.equal(r.status,200);assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',kind:'proposal',items:[2,1].map(n=>({reviewId:uuid(n),conversationId:uuid(20),sourceMessageId:uuid(21),status:'draft',requestVersion:'9007199254740993',createdAt:date})),nextCursor:{createdAt:date,reviewId:uuid(1)}});assert.deepEqual(h.events,['lock','connect','begin','review-acl','read','db-commit','central-commit']);});
test('overflow stream has null version, own message ID and short-page cursor',async()=>{const h=harness({kind:'overflow',rows:[row(1,'overflow')]});const r=await h.run();assert.equal(r.status,200);assert.equal(r.body.items[0].sourceMessageId,uuid(1));assert.equal(r.body.items[0].requestVersion,null);assert.equal(r.body.nextCursor,null);});
test('empty result is valid, full page cursor does not assert more rows',async()=>{const r=await harness({rows:[]}).run();assert.deepEqual(r.body.items,[]);assert.equal(r.body.nextCursor,null);});
test('cursor preserves microseconds and tie-break ID, same millisecond not rounded',async()=>{const cursor={createdAt:date,reviewId:uuid(2)};const h=harness({cursor,rows:[row(1),row(3,'proposal','2026-12-17T01:00:00.123455Z')]});assert.equal((await h.run()).status,200);});
test('second existing tenant and new tenant binding remain separate',async()=>{for(const id of ['cheongmaek','new_client'])assert.equal((await harness({id}).run()).body.clientId,id);});
test('legacy provisioning allowed, new provisioning and suspended denied',async()=>{assert.equal((await harness({state:'provisioning'}).run()).status,200);for(const options of [{state:'suspended'},{id:'new_client',state:'provisioning'}]){const h=harness(options);assert.equal((await h.run()).status,409);assert.ok(!h.events.includes('connect'));}});
test('foreign runtime, failed new binding and missing fingerprint deny before tenant connection',async()=>{for(const options of [{foreignRuntime:true},{id:'new_client',foreignRuntime:true},{id:'new_client',denyBinding:true},{id:'new_client',fingerprintMissing:true}]){const h=harness(options);assert.equal((await h.run()).status,409);assert.ok(!h.events.includes('connect'));}});
test('root required, repeated revocation denies before or after read and after commit',async()=>{for(const options of [{noAuth:true},...Array.from({length:5},(_,i)=>({revokeAt:i+2}))]){const h=harness(options);const r=await h.run();assert.equal(r.status,401);assert.equal('items' in r.body,false);}});
test('origin, content type, byte bound and malformed JSON denied',async()=>{const h=harness();assert.equal((await h.run(input(),{origin:'https://foreign.test'})).status,403);assert.equal((await h.run(input(),{'content-type':'text/plain'})).status,415);assert.equal((await h.run(input(),{},' '.repeat(4097))).status,413);assert.equal((await h.run(input(),{},'{')).status,400);assert.deepEqual(h.events,[]);});
test('body rejects role actor extras, invalid client, malformed cursor and limit',async()=>{const h=harness();for(const v of [input('proposal',{role:'owner'}),input('proposal',{actor}),input('proposal',{clientId:'pg_bad'}),input('bad'),input('proposal',{limit:51}),input('proposal',{limit:'2'}),input('proposal',{cursor:{reviewId:uuid(1),createdAt:'2026-02-30T00:00:00.123456Z'}}),input('proposal',{cursor:{reviewId:uuid(1),createdAt:'2026-12-17T01:00:00.123Z'}}),input('proposal',{cursor:{reviewId:'bad',createdAt:date}})])assert.equal((await h.run(v)).status,400);assert.deepEqual(h.events,[]);});
test('actual writer and metadata ACL or identity denial never queries review RPC',async()=>{for(const options of [{writerAcl:true},{reviewAcl:true},{foreignIdentity:true}]){const h=harness(options);assert.equal((await h.run()).status,503);assert.ok(!h.events.includes('read'));assert.ok(h.events.includes('rollback'));}});
test('malformed, extra, duplicate, unsorted or over-limit metadata fail closed',async()=>{for(const rows of [[{...row(),raw:'secret'}],[{...row(),request_version:1}],[{...row(),request_version:'9223372036854775808'}],[{...row(),review_status:'approved'}],[row(1),row(1)],[row(1),row(2)],[row(3),row(2),row(1)],[{...row(),created_at:'infinity'}]]){const h=harness({rows});const r=await h.run();assert.equal(r.status,503);assert.equal('items' in r.body,false);assert.ok(h.events.includes('rollback'));}});
test('overflow version/source mismatch and wrong kind fail closed',async()=>{for(const rows of [[row(1)],[{...row(1,'overflow'),request_version:'1'}],[{...row(1,'overflow'),source_message_id:uuid(2)}]])assert.equal((await harness({kind:'overflow',rows}).run()).status,503);});
test('nondecreasing cursor or same cursor row is rejected',async()=>{const cursor={createdAt:date,reviewId:uuid(2)};for(const rows of [[row(2)],[row(3)]])assert.equal((await harness({cursor,rows}).run()).status,503);});
test('read error and both uncertain commits suppress all metadata',async()=>{for(const options of [{readError:true},{dbCommit:true},{centralCommit:true}]){const r=await harness(options).run();assert.deepEqual(r.body,{ok:false,code:'REVIEW_QUEUE_UNAVAILABLE'});assert.equal(r.status,503);}});
test('suspension, credential rotation during read or after commit deny release',async()=>{for(const options of [{suspendAfter:true},{rotate:true},{rotateAfterCommit:true}]){const r=await harness(options).run();assert.equal(r.status,409);assert.equal('items' in r.body,false);}});
test('cancel during read or before admission never releases metadata',async()=>{const h=harness({abort:true});assert.equal((await h.run()).status,408);const before=harness();before.controller.abort();assert.equal((await before.run()).status,408);assert.deepEqual(before.events,[]);});
