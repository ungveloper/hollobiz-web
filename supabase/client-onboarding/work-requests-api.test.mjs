import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
import {generateNew} from './generate-install.mjs';
// STEP 09-1: mocked customer work-request route and server path. The SQL functions themselves are verified by the
// 28-work-requests.sql fixture, local-work-check.mjs and a local PostgreSQL 16 run; this file covers authorization order,
// input and result handling.
const nativeRequire=createRequire(import.meta.url), uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(900), date='2026-12-21T01:00:00.123456Z', later='2026-12-21T02:00:00.654321Z', rid=uuid(50), origin='https://example.test';
const item=(extra={})=>({id:rid,kind:'inquiry',title:'주차 문의',dueDate:'2030-01-15',status:'open',createdByEmail:'staff@example.com',mine:true,createdAt:date,updatedAt:date,version:'1',...extra});
const created={actorEmail:'staff@example.com',actorRole:'staff',action:'created',fromStatus:null,toStatus:'open',note:'',createdAt:date};
const detailRow=(extra={})=>({...item(),details:'<b>주차</b>\n가능한가요?',allowedStatuses:['cancelled'],events:[created],...extra});
const zero={open:1,in_progress:0,done:0,cancelled:0};
const listInput=(extra={})=>({action:'list',clientId:'hollobiz',status:null,cursor:null,...extra});
const createInput=(extra={})=>({action:'create',clientId:'hollobiz',kind:'inquiry',title:'주차 문의',details:'가능한가요?',dueDate:null,requestId:uuid(77),...extra});
const statusInput=(extra={})=>({action:'status',clientId:'hollobiz',id:rid,expectedVersion:'1',target:'cancelled',note:'',requestId:uuid(78),...extra});
function harness(options={}){
 const id=options.id??'hollobiz',writer={id,project:'fixture-project',host:'fixture-host',ca:'fixture-ca',password:'fixture-secret'},events=[];let held=false,identityCalls=0;
 const role=options.role??'staff';
 const postgres=opts=>{
  assert.equal(opts.username,id+'_conv_write.'+writer.project);assert.equal(opts.ssl.rejectUnauthorized,true);assert.ok(held);events.push('connect');let open=false;
  const sql=async(parts,...args)=>{const q=parts.join('?').trim();assert.ok(held);
   if(q==='begin isolation level repeatable read read only'||q==='begin isolation level read committed'){assert.ok(!open);open=true;events.push(q.includes('read only')?'begin-rr':'begin-rc');return [];}
   assert.ok(open);
   if(q==='commit'){events.push('db-commit');open=false;return [];}
   if(q==='rollback'){events.push('rollback');open=false;return [];}
   if(q.startsWith('set local '))return [];
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:!options.writerAcl}];
   if(q.includes('conversation_writer_identity_v1() as client_id'))return [{client_id:id}];
   if(q.includes("allowed_work_statuses_v1(text,boolean,text)')")&&q.includes('p.prosrc=?')){events.push('work-acl');
    const bodies=args.filter(v=>typeof v==='string'&&v.includes(`p_client is distinct from '${id}'`));assert.equal(bodies.length,4);
    const grants=JSON.parse(args.find(v=>typeof v==='string'&&v.startsWith('["')));
    assert.ok(grants.includes('work_requests.status.update')&&!grants.some(g=>/\.delete|work_request_events\.[a-z_]+\.update|work_requests\.(title|details|kind|created_by)\.update/.test(g)));
    return [{allowed:!options.workAcl}];}
   for(const [fn,name] of [['list_work_requests_v1','list'],['read_work_request_v1','detail'],['create_work_request_v1','create'],['change_work_request_status_v1','status']])
    if(q.includes(`select ai_work.${fn}(`)){events.push(name);events.push(args);if(options.dbError)throw Error('private db error');return [{result:options.result}];}
   throw Error('unexpected SQL '+q.slice(0,80));
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const access=()=>{identityCalls++;events.push('identity');
  if(options.noSession)return null;
  const r=options.changeAt&&identityCalls>=options.changeAt?'public':role;
  return {userId:actor,email:'Staff@Example.com',memberships:[{clientId:id,displayName:'홀로기업',role:r}]};};
 const stubs={
  'client-supabase-auth':{createClientAuth:async()=>({}),getClientAccessIdentity:async()=>access()},
  'client-auth-config':{getClientAuthConfig:()=>({origin})},
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{assert.equal(client,id);assert.ok(!held);held=true;events.push('lock');try{const result=await work(async(parts,...args)=>{const q=parts.join('?');
    assert.ok(q.includes('platform.authorize_client_knowledge_config_v1('));assert.equal(args[0],id);events.push('gate');
    if(options.newClient)assert.deepEqual(args.slice(1),[writer.project,'fixture-model','fingerprint']);else assert.deepEqual(args.slice(1),[null,null,null]);
    return [{allowed:!options.denyGate}];});events.push('central-commit');return result;}finally{held=false;}}},
  'client-budget-input':{isBudgetClient:v=>['hollobiz','cheongmaek'].includes(v)},
  'new-client-runtime':{resolveNewClientRuntime:()=>options.noRuntime?null:({...writer,model:'fixture-model'})},'new-client-binding':{runtimeFingerprint:()=>'fingerprint'},
 };
 const modules=new Map();
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='route'?'../../app/api/client/work-requests/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep==='next/server'?{connection:async()=>{}}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import '+dep);})(),mod,mod.exports);
  if(name==='client-conversation-writer')mod.exports.resolveConversationWriter=()=>options.noWriter?null:writer;
  return mod.exports;
 }
 const post=async(v,headers={},raw,url=origin+'/api/client/work-requests')=>{
  const req=new Request(url,{method:'POST',headers:{origin,'content-type':'application/json',...headers},body:raw??JSON.stringify(v)});const res=await load('route').POST(req);
  assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};
 };
 return {post,events,calls:()=>events.filter(e=>typeof e==='string'&&['list','detail','create','status'].includes(e))};
}

test('origin, content type, size, query string and JSON checked before any session or database work',async()=>{
 const h=harness();
 assert.equal((await h.post(listInput(),{origin:'https://foreign.test'})).status,403);
 assert.equal((await h.post(listInput(),{'content-type':'text/plain'})).status,415);
 assert.equal((await h.post(undefined,{},' '.repeat(16*1024+1))).status,413);
 assert.equal((await h.post(undefined,{},'{')).status,400);
 assert.equal((await h.post(listInput(),{},undefined,origin+'/api/client/work-requests?clientId=x')).status,400);
 assert.deepEqual(h.events,[]);
});
test('request body: exact shapes only, no actor/role/e-mail, text normalized and bounded',async()=>{
 const bad=[listInput({actor}),listInput({role:'owner'}),listInput({status:'closed'}),listInput({cursor:{createdAt:'2026-12-21T01:00:00Z',id:rid}}),listInput({cursor:{createdAt:date}}),listInput({clientId:'pg_x'}),
  {action:'detail',clientId:'hollobiz',id:'ABCDEF00-0000-4000-8000-000000000050'},createInput({email:'x@y.z'}),createInput({kind:'order'}),createInput({title:'   '}),createInput({title:'가'.repeat(121)}),createInput({title:'줄\n바꿈'}),
  createInput({details:'가'.repeat(2001)}),createInput({details:'a\u0000b'}),createInput({dueDate:'2030-02-30'}),createInput({dueDate:'1999-12-31'}),createInput({requestId:'x'}),
  statusInput({expectedVersion:1}),statusInput({expectedVersion:'0'}),statusInput({target:'deleted'}),statusInput({note:'가'.repeat(501)}),statusInput({role:'owner'})];
 for(const v of bad){const h=harness();const r=await h.post(v);assert.equal(r.status,400,JSON.stringify(v).slice(0,120));assert.deepEqual(h.events,[]);}
 const h=harness({result:{status:'ok',result:'created',id:rid}});
 const r=await h.post(createInput({title:'  주차 문의  ',details:'첫 줄\r\n둘째 줄  ',dueDate:'2030-01-15',kind:'booking'}));
 assert.equal(r.status,200);
 const args=h.events[h.events.indexOf('create')+1];
 assert.deepEqual(args,['hollobiz',actor,'staff@example.com','staff','booking','주차 문의','첫 줄\n둘째 줄','2030-01-15',uuid(77)]);
});
test('session first: no session 401, public or foreign membership 403, all before the runtime lock',async()=>{
 const a=harness({noSession:true});assert.equal((await a.post(listInput())).status,401);assert.ok(!a.events.includes('lock'));
 const b=harness({role:'public'});const rb=await b.post(listInput());assert.equal(rb.status,403);assert.deepEqual(rb.body,{ok:false,code:'ACCESS_DENIED'});assert.ok(!b.events.includes('lock'));
 const c=harness({id:'cheongmaek'});assert.equal((await c.post(listInput())).status,403);assert.ok(!c.events.includes('lock'));
});
test('inside the lock: configuration gate, live identity recheck, then exactly one tenant call',async()=>{
 const h=harness({result:{status:'ok',items:[item()],hasMore:false,counts:zero}});const r=await h.post(listInput());
 assert.equal(r.status,200);
 assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',role:'staff',items:[item()],nextCursor:null,counts:zero});
 assert.deepEqual(h.events.filter(e=>typeof e==='string'),['identity','lock','gate','identity','connect','begin-rr','work-acl','list','db-commit','central-commit']);
 assert.deepEqual(h.events[h.events.indexOf('list')+1],['hollobiz',actor,'staff',null,null,null,20]);
 for(const options of [{denyGate:true},{noWriter:true},{id:'new_client',newClient:true,noRuntime:true}]){const g=harness(options);const out=await g.post(listInput({clientId:options.id??'hollobiz'}));assert.equal(out.status,409);assert.deepEqual(out.body,{ok:false,code:'CLIENT_NOT_READY'});assert.deepEqual(g.calls(),[]);assert.ok(!g.events.includes('connect'));}
 const changed=harness({changeAt:2});assert.equal((await changed.post(statusInput())).status,403);assert.deepEqual(changed.calls(),[]);
});
test('new clients pass their verified binding to the same gate',async()=>{
 const h=harness({id:'new_client',newClient:true,result:{status:'ok',items:[],hasMore:false,counts:{open:0,in_progress:0,done:0,cancelled:0}}});
 assert.equal((await h.post(listInput({clientId:'new_client'}))).status,200);
});
test('writer or work boundary failure never calls the tenant function; private errors stay private',async()=>{
 for(const options of [{writerAcl:true},{workAcl:true},{dbError:true}]){const h=harness({...options,result:{status:'ok',items:[],hasMore:false,counts:zero}});const r=await h.post(listInput());assert.equal(r.status,503);assert.deepEqual(r.body,{ok:false,code:'WORK_UNAVAILABLE'});if(!options.dbError)assert.deepEqual(h.calls(),[]);assert.ok(h.events.includes('rollback'));}
});
test('list: cursor passed exactly; strict page parsing (order, filter, size, extras)',async()=>{
 const h=harness({result:{status:'ok',items:[item({status:'done'})],hasMore:false,counts:zero}});
 assert.equal((await h.post(listInput({status:'done',cursor:{createdAt:later,id:uuid(60)}}))).status,200);
 assert.deepEqual(h.events[h.events.indexOf('list')+1],['hollobiz',actor,'staff','done',later,uuid(60),20]);
 const many=Array.from({length:20},(_,i)=>item({id:uuid(100-i)}));
 const full=await harness({result:{status:'ok',items:many,hasMore:true,counts:zero}}).post(listInput());
 assert.deepEqual(full.body.nextCursor,{createdAt:date,id:uuid(81)});
 const bad=[{status:'ok',items:[item(),item()],hasMore:false,counts:zero},{status:'ok',items:[item({id:uuid(1)}),item({id:uuid(2)})],hasMore:false,counts:zero},{status:'ok',items:[item({extra:1})],hasMore:false,counts:zero},
  {status:'ok',items:[item({kind:'order'})],hasMore:false,counts:zero},{status:'ok',items:[item()],hasMore:true,counts:zero},{status:'ok',items:[],hasMore:false,counts:{open:0}},{status:'ok',items:[item({title:' x'})],hasMore:false,counts:zero},
  {status:'ok',items:[item({version:'0'})],hasMore:false,counts:zero},{status:'invalid'},{status:'ok',items:Array.from({length:21},(_,i)=>item({id:uuid(100-i)})),hasMore:false,counts:zero}];
 for(const result of bad){const r=await harness({result}).post(listInput());assert.equal(r.status,503,JSON.stringify(result).slice(0,120));}
 const filtered=await harness({result:{status:'ok',items:[item({status:'open'})],hasMore:false,counts:zero}}).post(listInput({status:'done'}));assert.equal(filtered.status,503);
});
test('detail: text returned as stored, history checked, fixed codes for refusals',async()=>{
 const r=await harness({result:{status:'ok',request:detailRow()}}).post({action:'detail',clientId:'hollobiz',id:rid});
 assert.equal(r.status,200);assert.equal(r.body.request.details,'<b>주차</b>\n가능한가요?');
 for(const [result,http,code] of [[{status:'not_found'},404,'WORK_NOT_FOUND'],[{status:'too_large'},413,'WORK_TOO_LARGE'],[{status:'invalid'},503,'WORK_UNAVAILABLE']]){const x=await harness({result}).post({action:'detail',clientId:'hollobiz',id:rid});assert.equal(x.status,http);assert.deepEqual(x.body,{ok:false,code});}
 const bad=[detailRow({id:uuid(51)}),detailRow({events:[]}),detailRow({allowedStatuses:['open']}),detailRow({allowedStatuses:['cancelled','cancelled']}),detailRow({events:[{...created,action:'status_changed'}]}),
  detailRow({status:'done',events:[created]}),detailRow({events:[created,{...created,action:'status_changed',fromStatus:'open',toStatus:'open'}]}),detailRow({events:[{...created,actorRole:'public'}]}),detailRow({details:'a\u0001'})];
 for(const row of bad){const x=await harness({result:{status:'ok',request:row}}).post({action:'detail',clientId:'hollobiz',id:rid});assert.equal(x.status,503,JSON.stringify(row).slice(0,160));}
});
test('create and status: read-committed write with the session actor; outcomes map to fixed codes',async()=>{
 const c=harness({result:{status:'ok',result:'created',id:rid}});const rc=await c.post(createInput());
 assert.deepEqual(rc.body,{ok:true,clientId:'hollobiz',role:'staff',result:'created',id:rid});
 assert.deepEqual(c.events.filter(e=>typeof e==='string'),['identity','lock','gate','identity','connect','begin-rc','work-acl','create','db-commit','central-commit']);
 assert.equal((await harness({result:{status:'ok',result:'already_done',id:rid}}).post(createInput())).body.result,'already_done');
 assert.deepEqual((await harness({result:{status:'limit'}}).post(createInput())).body,{ok:false,code:'WORK_LIMIT'});
 const s=harness({role:'admin',result:{status:'ok',result:'changed',newStatus:'done',version:'2'}});const rs=await s.post(statusInput({target:'done',note:'안내 완료'}));
 assert.deepEqual(rs.body,{ok:true,clientId:'hollobiz',role:'admin',id:rid,result:'changed',newStatus:'done',version:'2'});
 assert.deepEqual(s.events[s.events.indexOf('status')+1],['hollobiz',actor,'staff@example.com','admin',rid,'1','done','안내 완료',uuid(78)]);
 for(const [result,http,body] of [[{status:'not_found'},404,{ok:false,code:'WORK_NOT_FOUND'}],[{status:'not_allowed'},403,{ok:false,code:'WORK_NOT_ALLOWED'}],[{status:'stale',currentVersion:'3',currentStatus:'done'},409,{ok:false,code:'WORK_STALE',currentStatus:'done'}]]){
  const x=await harness({result}).post(statusInput());assert.equal(x.status,http);assert.deepEqual(x.body,body);}
 for(const result of [{status:'ok',result:'changed',newStatus:'done',version:'2'},{status:'ok',result:'changed',newStatus:'cancelled'},{status:'invalid'},{status:'stale'},'ok'])
  {const x=await harness({result}).post(statusInput());assert.equal(x.status,503,JSON.stringify(result));assert.deepEqual(x.body,{ok:false,code:'WORK_UNAVAILABLE'});}
});
test('server SQL bodies match the committed migration; grants list closed; processing record append-only',()=>{
 const src=fs.readFileSync(new URL('../../app/_lib/client-conversation-writer.ts',import.meta.url),'utf8'),sql=fs.readFileSync(new URL('./knowledge-v1/28-work-requests.sql',import.meta.url),'utf8');
 const constant=name=>JSON.parse(src.match(new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*");`))[1]);
 const fn=sig=>{const s=sql.indexOf(`create function ai_work.${sig}(`),b=sql.indexOf('as $$',s)+5;return sql.slice(b,sql.indexOf('$$;',b));};
 for(const [c,f] of [['WORK_LIST_BODY','list_work_requests_v1'],['WORK_READ_BODY','read_work_request_v1'],['WORK_CREATE_BODY','create_work_request_v1'],['WORK_STATUS_BODY','change_work_request_status_v1'],['WORK_ALLOWED_BODY','allowed_work_statuses_v1']])assert.equal(constant(c),fn(f),c);
 for(const f of ['list_work_requests_v1','read_work_request_v1'])assert.ok(!/\b(insert into|update ai_work|delete from|truncate|pg_advisory|ai_billing|ai_knowledge)\b/i.test(fn(f)),f);
 for(const f of ['create_work_request_v1','change_work_request_status_v1']){const b=fn(f);assert.ok(!/delete from|truncate|ai_billing|ai_knowledge|update ai_work\.work_request_events/i.test(b),f);assert.match(b,/pg_advisory_xact_lock\(hashtextextended\('ai_work:mutation:v1:'\|\|p_client,0\)\)/);assert.match(b,/current_setting\('transaction_isolation'\)<>'read committed'/);}
 assert.match(fn('change_work_request_status_v1'),/x\.version=p_expected_version;/);
 const block=src.slice(src.indexOf('const WORK_COLUMNS = ['),src.indexOf('] as const;',src.indexOf('const WORK_COLUMNS = [')));
 const listed=new Set();for(const m of block.matchAll(/\["(select|update|insert)",\{([^}]+)\}\]/g))for(const t of m[2].matchAll(/(\w+):\[([^\]]+)\]/g))for(const c of t[2].matchAll(/"(\w+)"/g))listed.add(`${t[1]}.${c[1]}.${m[1]}`);
 const granted=new Set();for(const m of sql.matchAll(/^grant (select|update|insert)\(([^)]+)\) on ai_work\.(\w+) to __CLIENT_ID___work_exec;$/gm))for(const c of m[2].split(','))granted.add(`${m[3]}.${c}.${m[1]}`);
 assert.equal(granted.size,50);assert.deepEqual([...listed].sort(),[...granted].sort());
 assert.ok(![...granted].some(g=>g.startsWith('work_request_events.')&&g.endsWith('.update')));
 assert.equal((sql.match(/^grant execute on function ai_work\.[^;]+ to __CLIENT_ID___conv_write;$/gm)||[]).length,4);
 assert.doesNotMatch(sql,/grant[^;]*allowed_work_statuses_v1[^;]*to __CLIENT_ID___conv_write/);
 assert.doesNotMatch(sql,/create (table|policy)[^;]*ai_knowledge\./);
});
test('fresh installs include the work schema after 06E-2, owned by its own NOLOGIN executor',()=>{
 const n=generateNew('sample_client');
 assert.equal((n.match(/^create schema ai_work;$/gm)||[]).length,1);
 assert.ok(n.indexOf('create schema ai_work;')>n.indexOf('create function ai_knowledge.restore_knowledge_revision_v1('));
 for(const f of ['list_work_requests_v1','read_work_request_v1','create_work_request_v1','change_work_request_status_v1'])assert.match(n,new RegExp(`alter function ai_work\\.${f}\\([^)]*\\) owner to sample_client_work_exec;`));
 assert.match(n,/exception when sqlstate 'P0901'/);
 assert.doesNotMatch(n,/alter role[^;]*login\b/i);
});
