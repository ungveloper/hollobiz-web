import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
import ts from 'typescript';
// STEP 07-1: mocked admin API-key route + key helpers. The SQL functions are verified by the rollback-only
// probes inside supabase/platform-v1/11-client-api-keys.sql (run against hollobiz-web); this file covers the route.
const nativeRequire=createRequire(import.meta.url);
const ROOT='root@example.com', created='2026-12-18T08:00:00.123456+00:00';
const row=(id,extra={})=>({id,label:'홈페이지 챗봇',scope:'knowledge.read.public',status:'active',createdAt:created,revokedAt:null,version:'1',...extra});
function harness(options={}){
 const calls=[];const modules=new Map();
 const stubs={
  'admin-supabase-auth':{createAdminSupabaseClient:async()=>options.noAuth?null:{rpc:async(name,args)=>{calls.push({name,args});if(options.rpcError)return {data:null,error:{message:'private'}};return {data:typeof options.data==='function'?options.data(args):options.data,error:null};}},getAdminSession:async()=>options.noSession?null:{user:{email:' Root@Example.com '}}},
  'supabase-auth-config':{getSupabaseAuthConfig:()=>({origin:'https://example.test'})},
 };
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='route'?'../../app/api/admin/client-api-keys/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import '+dep);})(),mod,mod.exports);
  return mod.exports;
 }
 const call=async(body,headers={},raw)=>{const res=await load('route').POST(new Request('https://example.test/api/admin/client-api-keys',{method:'POST',headers:{origin:'https://example.test','content-type':'application/json',...headers},body:raw??JSON.stringify(body)}));
  assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};};
 return {call,calls,lib:()=>load('client-api-key')};
}
const ok=(clientId,keys,extra={})=>({ok:true,rootEmail:ROOT,clientId,keys,...extra});

test('rejects origin, session and malformed input before any RPC',async()=>{
 for(const [opts,body,headers,status,code] of [
  [{},{action:'list',clientId:'hollobiz'},{origin:'https://evil.test'},403,'INVALID_ORIGIN'],
  [{noSession:true},{action:'list',clientId:'hollobiz'},{},401,'UNAUTHORIZED'],
  [{},{action:'list',clientId:'Hollobiz'},{},400,'INVALID_REQUEST'],
  [{},{action:'list',clientId:'hollobiz',role:'owner'},{},400,'INVALID_REQUEST'],
  [{},{action:'issue',clientId:'hollobiz',label:' padded '},{},400,'INVALID_REQUEST'],
  [{},{action:'issue',clientId:'hollobiz',label:'x'.repeat(61)},{},400,'INVALID_REQUEST'],
  [{},{action:'issue',clientId:'hollobiz',label:'a\u0007b'},{},400,'INVALID_REQUEST'],
  [{},{action:'issue',clientId:'hollobiz',label:'ok',secretSha256:'a'.repeat(64)},{},400,'INVALID_REQUEST'],
  [{},{action:'revoke',id:'not-a-uuid',expectedVersion:'1'},{},400,'INVALID_REQUEST'],
  [{},{action:'revoke',id:crypto.randomUUID(),expectedVersion:'0'},{},400,'INVALID_REQUEST'],
  [{},{action:'drop',clientId:'hollobiz'},{},400,'INVALID_REQUEST'],
 ]){const h=harness(opts);const r=await h.call(body,headers);assert.equal(r.status,status);assert.deepEqual(r.body,{ok:false,code});assert.equal(h.calls.length,0);}
 const h=harness();const r=await h.call(null,{},'{"action":"list","clientId":"'+'a'.repeat(5000)+'"}');assert.equal(r.status,400);assert.equal(h.calls.length,0);
 const t=harness();assert.equal((await t.call(null,{'content-type':'text/plain'},'{"action":"list","clientId":"hollobiz"}')).status,400);assert.equal(t.calls.length,0);
});

test('list: one RPC with nulls, snapshot released without any hash',async()=>{
 const id=crypto.randomUUID();const h=harness({data:ok('hollobiz',[row(id)])});
 const r=await h.call({action:'list',clientId:'hollobiz'});
 assert.equal(r.status,200);assert.deepEqual(h.calls,[{name:'hollobiz_client_api_keys_v1',args:{p_action:'list',p_client_id:'hollobiz',p_label:null,p_id:null,p_secret_sha256:null,p_version:null}}]);
 assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',keys:[row(id)]});
});

test('issue: DB gets only id + SHA-256 of the secret; plaintext returned once and round-trips',async()=>{
 const h=harness({data:args=>ok('cheongmaek',[row(args.p_id,{label:'홈페이지 챗봇'})])});
 const r=await h.call({action:'issue',clientId:'cheongmaek',label:'홈페이지 챗봇'});
 assert.equal(r.status,200);const a=h.calls[0].args;
 assert.equal(a.p_action,'issue');assert.equal(a.p_client_id,'cheongmaek');assert.equal(a.p_label,'홈페이지 챗봇');assert.equal(a.p_version,null);
 assert.match(a.p_id,/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);assert.match(a.p_secret_sha256,/^[0-9a-f]{64}$/);
 const key=r.body.issued.key;assert.equal(r.body.issued.id,a.p_id);assert.match(key,/^hbk_[0-9a-f]{32}_[A-Za-z0-9_-]{43}$/);
 const secret=key.split('_').slice(2).join('_');assert.ok(!JSON.stringify(h.calls).includes(secret));
 assert.equal(crypto.createHash('sha256').update(secret).digest('hex'),a.p_secret_sha256);
 assert.deepEqual(h.lib().parseClientApiKey(key),{id:a.p_id,sha256:a.p_secret_sha256});
 const second=harness({data:args=>ok('cheongmaek',[row(args.p_id)])});await second.call({action:'issue',clientId:'cheongmaek',label:'b'});
 assert.notEqual(second.calls[0].args.p_id,a.p_id);assert.notEqual(second.calls[0].args.p_secret_sha256,a.p_secret_sha256);
});

test('issue: committed but new key absent from snapshot -> uncertain, key withheld',async()=>{
 const h=harness({data:ok('hollobiz',[row(crypto.randomUUID())])});
 const r=await h.call({action:'issue',clientId:'hollobiz',label:'x'});assert.equal(r.status,503);assert.deepEqual(r.body,{ok:false,code:'API_KEY_REGISTRY_UNAVAILABLE'});
});

test('revoke: id and version forwarded; DB codes mapped; unknown and malformed results fail closed',async()=>{
 const id=crypto.randomUUID();
 const h=harness({data:ok('hollobiz',[row(id,{status:'revoked',revokedAt:created,version:'2'})])});
 const r=await h.call({action:'revoke',id,expectedVersion:'1'});assert.equal(r.status,200);
 assert.deepEqual(h.calls[0].args,{p_action:'revoke',p_client_id:null,p_label:null,p_id:id,p_secret_sha256:null,p_version:'1'});
 for(const [code,status,mapped] of [['UNAUTHORIZED',403,'UNAUTHORIZED'],['INVALID_REQUEST',400,'INVALID_REQUEST'],['CLIENT_NOT_FOUND',404,'CLIENT_NOT_FOUND'],['CLIENT_NOT_READY',409,'CLIENT_NOT_READY'],['KEY_LIMIT',409,'KEY_LIMIT'],['KEY_CONFLICT',409,'KEY_CONFLICT'],['STALE_KEY',409,'STALE_KEY'],['PRIVATE_DETAIL',503,'API_KEY_REGISTRY_UNAVAILABLE']]){
  const x=harness({data:{ok:false,code}});const y=await x.call({action:'list',clientId:'hollobiz'});assert.equal(y.status,status);assert.deepEqual(y.body,{ok:false,code:mapped});}
 for(const data of [
  null,[],ok('cheongmaek',[]),{...ok('hollobiz',[]),rootEmail:'other@example.com'},ok('hollobiz',[{...row(id),secretSha256:'a'.repeat(64)}]),
  ok('hollobiz',[row(id),row(id)]),ok('hollobiz',[row(id,{status:'revoked'})]),ok('hollobiz',[row(id,{revokedAt:created})]),ok('hollobiz',[row(id,{scope:'knowledge.read.staff'})]),
 ]){const x=harness({data});const y=await x.call({action:'list',clientId:'hollobiz'});assert.equal(y.status,503,JSON.stringify(data));assert.deepEqual(y.body,{ok:false,code:'API_KEY_REGISTRY_UNAVAILABLE'});}
 const e=harness({rpcError:true});assert.equal((await e.call({action:'list',clientId:'hollobiz'})).status,503);
});

test('parseClientApiKey accepts only the exact format',()=>{
 const {parseClientApiKey,generateClientApiKey}=harness().lib();const g=generateClientApiKey();
 assert.deepEqual(parseClientApiKey(g.key),{id:g.id,sha256:g.sha256});
 for(const v of [null,1,'',g.key+' ',' '+g.key,g.key.toUpperCase(),g.key.replace('hbk_','hbx_'),g.key.slice(0,-1),g.key+'A','Bearer '+g.key,g.key.replace(/_([A-Za-z0-9_-]{43})$/,'_'+'+'.repeat(43))])assert.equal(parseClientApiKey(v),null);
});
