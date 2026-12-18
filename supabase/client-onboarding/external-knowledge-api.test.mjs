import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import ts from 'typescript';
// STEP 07-2: mocked external public knowledge route. The admission SQL is verified by the rollback-only probes
// in supabase/platform-v1/12-client-api-key-admission.sql (run against hollobiz-web); this file covers the server path.
const nativeRequire=createRequire(import.meta.url);
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const entry=n=>({entryId:uuid(n),revisionNo:1,title:'진료 시간',content:'평일 9시~18시'});
function makeKey(){const id=crypto.randomUUID(),secret=crypto.randomBytes(32).toString('base64url');return {id,key:`hbk_${id.replaceAll('-','')}_${secret}`,sha256:crypto.createHash('sha256').update(secret).digest('hex')};}
function harness(options={}){
 const events=[];const modules=new Map();const id=options.id??'hollobiz';const k=options.key??makeKey();
 const reader={id,project:'proj',host:'host',ca:'ca'};
 const stubs={
  'client-install-sync-connection':{createInstallationSyncConnection:()=>{const db=async(parts,...args)=>{const q=parts.join('?');assert.ok(q.includes('platform.resolve_client_api_key_v1(?,?)'));events.push('resolve');assert.deepEqual(args,[k.id,k.sha256]);if(options.resolveError)throw Error('private');return [{client_id:options.resolved===undefined?id:options.resolved}];};db.end=async()=>{events.push('resolve-end')};return db;}},
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{assert.equal(client,options.resolved===undefined?id:options.resolved);events.push('lock');const sql=async(parts,...args)=>{const q=parts.join('?');
   if(q.includes('platform.admit_client_api_key_v1(?,?)')){events.push('admit');assert.deepEqual(args,[k.id,k.sha256]);return [{result:Object.hasOwn(options,'admit')?options.admit:{ok:true,clientId:client}}];}
   if(q.includes('platform.authorize_client_knowledge_config_v1(?,?,?,?)')){events.push('gate');assert.deepEqual(args,options.gateArgs??[client,null,null,null]);return [{allowed:options.gate??true}];}
   throw Error('unexpected SQL '+q);};const result=await work(sql);events.push('commit');return result;}},
  'new-client-runtime':{resolveNewClientRuntime:()=>options.runtime??null},
  'new-client-binding':{runtimeFingerprint:()=>'f'.repeat(64)},
  'client-knowledge-reader':{
   validKnowledgeClientId:v=>typeof v==='string'&&/^[a-z][a-z0-9_]{0,45}$/.test(v),
   validKnowledgeCursor:v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v),
   resolveKnowledgeReader:c=>options.noReader?null:{...reader,id:c},
   readApprovedKnowledge:async(r,role,after,limit)=>{events.push('read');assert.equal(r.id,options.resolved===undefined?id:options.resolved);assert.equal(role,'public');if(options.readError)throw Error('private');return options.entries?.(after,limit)??[];},
  },
 };
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='route'?'../../app/api/v1/knowledge/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import '+dep);})(),mod,mod.exports);
  return mod.exports;
 }
 const call=async(qs='',auth=`Bearer ${k.key}`)=>{const headers=auth===null?{}:{authorization:auth};const res=await load('route').GET(new Request('https://example.test/api/v1/knowledge'+qs,{headers}));
  assert.equal(res.headers.get('cache-control'),'private, no-store');assert.equal(res.headers.get('access-control-allow-origin'),null);return {status:res.status,headers:res.headers,body:await res.json()};};
 return {call,events,key:k};
}

test('missing or malformed key: 401 before any DB access',async()=>{
 const k=makeKey();
 for(const auth of [null,'',k.key,'bearer '+k.key,'Bearer  '+k.key,'Bearer '+k.key+' x','Basic '+k.key,'Bearer '+k.key.toUpperCase(),'Bearer '+k.key.slice(0,-1),'Bearer '+'x'.repeat(300)]){
  const h=harness({key:k});const r=await h.call('',auth);assert.equal(r.status,401);assert.deepEqual(r.body,{ok:false,code:'INVALID_API_KEY'});assert.equal(r.headers.get('www-authenticate'),'Bearer realm="hollobiz"');assert.deepEqual(h.events,[]);}
});

test('invalid query: 400 before any DB access',async()=>{
 for(const qs of ['?limit=0','?limit=51','?limit=05','?limit=1.5','?cursor=abc','?cursor='+uuid(1)+'&cursor='+uuid(2),'?limit=1&limit=2','?clientId=cheongmaek','?role=owner']){
  const h=harness();const r=await h.call(qs);assert.equal(r.status,400,qs);assert.deepEqual(r.body,{ok:false,code:'INVALID_REQUEST'});assert.deepEqual(h.events,[]);}
});

test('unknown, revoked or inactive key: 401 without taking a tenant lock',async()=>{
 const h=harness({resolved:null});const r=await h.call();assert.equal(r.status,401);assert.deepEqual(h.events,['resolve','resolve-end']);
});

test('happy path: key decides the client, role is public, admission and gate under the lock, cursor paging',async()=>{
 const h=harness({entries:(after,limit)=>{assert.equal(after,null);assert.equal(limit,20);return [entry(1),entry(2)];}});
 const r=await h.call();assert.equal(r.status,200);assert.deepEqual(r.body,{ok:true,entries:[entry(1),entry(2)],nextCursor:null});
 assert.deepEqual(h.events,['resolve','resolve-end','lock','admit','gate','read','commit']);
 const p=harness({id:'cheongmaek',entries:(after,limit)=>{assert.equal(after,uuid(1));assert.equal(limit,2);return [entry(2),entry(3)];}});
 const q=await p.call('?limit=2&cursor='+uuid(1));assert.equal(q.status,200);assert.equal(q.body.nextCursor,uuid(3));
});

test('rate limited: 429 with Retry-After, nothing read',async()=>{
 const h=harness({admit:{ok:false,code:'RATE_LIMITED',retryAfter:17}});const r=await h.call();
 assert.equal(r.status,429);assert.equal(r.headers.get('retry-after'),'17');assert.deepEqual(r.body,{ok:false,code:'RATE_LIMITED'});assert.ok(!h.events.includes('read'));
 const bad=harness({admit:{ok:false,code:'RATE_LIMITED',retryAfter:'x'}});assert.equal((await bad.call()).headers.get('retry-after'),'60');
});

test('admission revoked meanwhile or bound to another client: 401, nothing read',async()=>{
 for(const admit of [{ok:false,code:'DENIED'},{ok:true,clientId:'cheongmaek'},null,{ok:'true',clientId:'hollobiz'}]){
  const h=harness({admit});const r=await h.call();assert.equal(r.status,401,JSON.stringify(admit));assert.ok(!h.events.includes('read'));assert.ok(!h.events.includes('gate'));}
});

test('configuration, reader and DB failures fail closed with 503',async()=>{
 for(const opts of [{gate:false},{noReader:true},{readError:true},{resolveError:true},{id:'newclinic'},{id:'newclinic',runtime:{project:'other',host:'host',ca:'ca',model:'m'}}]){
  const h=harness(opts);const r=await h.call();assert.equal(r.status,503,JSON.stringify(opts));assert.deepEqual(r.body,{ok:false,code:'KNOWLEDGE_UNAVAILABLE'});}
 const n=harness({id:'newclinic',runtime:{project:'proj',host:'host',ca:'ca',model:'gpt-6.2-sol'},gateArgs:['newclinic','proj','gpt-6.2-sol','f'.repeat(64)],entries:()=>[entry(1)]});
 const r=await n.call();assert.equal(r.status,200);assert.deepEqual(r.body.entries,[entry(1)]);
});
