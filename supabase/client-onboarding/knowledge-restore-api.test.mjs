import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
// STEP 06E-2: mocked version-list and restore routes and server path. The SQL functions themselves are verified by the
// 27-knowledge-restore.sql fixture and a local PostgreSQL 16 run; this file covers authorization order, input and result handling.
const nativeRequire=createRequire(import.meta.url), uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const actor=uuid(900), date='2026-12-18T01:00:00.123456Z', later='2026-12-18T02:00:00.654321Z', entryId=uuid(50);
const rev=(n,extra={})=>({revisionNo:n,title:'진료 안내',content:`<b>버전 ${n}</b>`,minimumRole:'public',approvedBy:actor,approvedAt:n>1?later:date,restoredFrom:null,...extra});
const entry=(extra={})=>({entryId,status:'active',currentRevisionNo:3,categoryName:'진료',revisions:[rev(3,{restoredFrom:{revisionNo:1,fromRevisionNo:2}}),rev(2,{minimumRole:'staff'}),rev(1)],...extra});
const listInput=(extra={})=>({clientId:'hollobiz',entryId,...extra});
const restoreInput=(extra={})=>({clientId:'hollobiz',entryId,expectedRevisionNo:3,restoreRevisionNo:1,requestId:uuid(77),...extra});
function harness(options={}){
 const id=options.id??'hollobiz',writer={id,project:'fixture-project',host:'fixture-host',ca:'fixture-ca',password:'fixture-secret'},events=[];let held=false,authCalls=0,gateCalls=0;
 const postgres=opts=>{
  assert.equal(opts.username,id+'_conv_write.'+writer.project);assert.equal(opts.ssl.rejectUnauthorized,true);assert.ok(held);events.push('connect');let open=false;
  const sql=async(parts,...args)=>{const q=parts.join('?').trim();assert.ok(held);
   if(q==='begin isolation level repeatable read read only'||q==='begin isolation level read committed'){assert.ok(!open);open=true;events.push(q.includes('read only')?'begin-rr':'begin-rc');return [];}
   assert.ok(open);
   if(q==='commit'){events.push('db-commit');if(options.dbCommit)throw Error('private db error');open=false;return [];}
   if(q==='rollback'){events.push('rollback');open=false;return [];}
   if(q.startsWith('set local '))return [];
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:!options.writerAcl}];
   if(q.includes('conversation_writer_identity_v1() as client_id'))return [{client_id:options.foreignIdentity?'foreign':id}];
   if(q.includes("restore_knowledge_revision_v1(text,uuid,integer,integer,uuid,uuid)')")&&q.includes('p.prosrc=?')){events.push('restore-acl');
    assert.ok(q.includes('knowledge\\_restore\\_%')&&q.includes('knowledge_restore_once_idx')&&q.includes('learning_search_tokens_v1'));
    const bodies=args.filter(v=>typeof v==='string'&&v.includes(`p_client is distinct from '${id}'`));assert.equal(bodies.length,2);
    const grants=JSON.parse(args.find(v=>typeof v==='string'&&v.startsWith('["')));
    assert.ok(grants.includes('knowledge_revisions.content.insert')&&grants.includes('knowledge_entries.current_revision_no.update')&&!grants.some(g=>/billing|change_|approval_events|conversation|\.delete|knowledge_entries\.status\.update|categories\.(?!client_id|id|current_revision_no|status)/.test(g)));
    return [{allowed:!options.restoreAcl}];}
   if(q.includes('select ai_knowledge.read_knowledge_revisions_v1(')){events.push('list');assert.deepEqual(args,[id,entryId]);if(options.readError)throw Error('private db error');return [{result:options.result??{status:'ok',entry:entry()}}];}
   if(q.includes('select ai_knowledge.restore_knowledge_revision_v1(')){events.push('restore');assert.deepEqual(args,[id,entryId,3,1,actor,uuid(77)]);if(options.readError)throw Error('private db error');return [{result:options.result??{status:'ok',result:'restored',revisionNo:4}}];}
   throw Error('unexpected SQL '+q.slice(0,80));
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const stubs={
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{assert.equal(client,id);assert.ok(!held);held=true;events.push('lock');try{const result=await work(async(parts,...args)=>{const q=parts.join('?');assert.equal(args[0],id);assert.equal(args[1],actor);if(q.includes('client_runtime_state_v1')){gateCalls++;return [{status:options.suspendAfter&&gateCalls>1?'suspended':options.state??'active'}];}assert.ok(q.includes('authorize_new_client_budget_v1'));return [{allowed:!options.denyBinding}];});if(options.centralCommit)throw Error('private central error');events.push('central-commit');return result;}finally{held=false;}}},
  'client-budget-input':{isBudgetClient:v=>['hollobiz','cheongmaek'].includes(v)},
  'new-client-runtime':{resolveNewClientRuntime:()=>({...writer,model:'fixture-model'})},'new-client-binding':{runtimeFingerprint:()=>'fingerprint'},
  'client-infrastructure':{getClientSupabaseConfig:()=>({url:`https://${writer.project}.supabase.co`})},
  'admin-supabase-auth':{createAdminSupabaseClient:async()=>({}),getAdminSession:async()=>{authCalls++;return options.noAuth||options.revokeAt&&authCalls>=options.revokeAt?null:{user:{id:actor}};}},'supabase-auth-config':{getSupabaseAuthConfig:()=>({origin:'https://example.test'})},
 };
 const modules=new Map();
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='list-route'?'../../app/api/admin/knowledge-revisions/route.ts':name==='restore-route'?'../../app/api/admin/knowledge-restore/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mod={exports:{}};modules.set(name,mod);new Function('require','module','exports',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('unexpected import');})(),mod,mod.exports);
  if(name==='client-conversation-writer')mod.exports.resolveConversationWriter=()=>writer;
  return mod.exports;
 }
 const call=async(route,v,headers={},raw)=>{
  const req=new Request('https://example.test/api/admin/'+(route==='list-route'?'knowledge-revisions':'knowledge-restore'),{method:'POST',headers:{origin:'https://example.test','content-type':'application/json',...headers},body:raw??JSON.stringify(v)});const res=await load(route).POST(req);assert.equal(res.headers.get('cache-control'),'private, no-store');return {status:res.status,body:await res.json()};
 };
 return {list:(v=listInput({clientId:id}),headers,raw)=>call('list-route',v,headers,raw),restore:(v=restoreInput({clientId:id}),headers,raw)=>call('restore-route',v,headers,raw),events};
}

test('list: repeatable-read snapshot, boundary check, one RPC call, versions released unchanged',async()=>{
 const h=harness();const r=await h.list();assert.equal(r.status,200);
 assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',entry:entry()});
 assert.deepEqual(h.events,['lock','connect','begin-rr','restore-acl','list','db-commit','central-commit']);
 for(const e of [entry({status:'archived'}),entry({categoryName:null}),entry({currentRevisionNo:1,revisions:[rev(1)]})])assert.equal((await harness({result:{status:'ok',entry:e}}).list()).status,200);
});
test('list: database outcomes map to fixed codes; malformed versions fail closed',async()=>{
 for(const [result,http,code] of [[{status:'not_found'},404,'KNOWLEDGE_NOT_FOUND'],[{status:'too_large'},413,'KNOWLEDGE_REVISIONS_TOO_LARGE'],[{status:'invalid'},503,'KNOWLEDGE_REVISIONS_UNAVAILABLE']]){const r=await harness({result}).list();assert.equal(r.status,http);assert.deepEqual(r.body,{ok:false,code});}
 const bad=[entry({extra:1}),entry({entryId:uuid(51)}),entry({status:'draft'}),entry({currentRevisionNo:4}),entry({revisions:[]}),entry({revisions:[rev(1),rev(2),rev(3)]}),entry({revisions:[rev(3),rev(3)]}),
  entry({revisions:[rev(3,{minimumRole:'root'})]}),entry({revisions:[rev(3,{approvedBy:'root'})]}),entry({revisions:[rev(3,{approvedAt:'2026-12-18T01:00:00Z'})]}),entry({revisions:[rev(3,{extra:1})]}),
  entry({revisions:[rev(3,{restoredFrom:{revisionNo:3,fromRevisionNo:2}})]}),entry({revisions:[rev(3,{restoredFrom:{revisionNo:1,fromRevisionNo:1}})]}),entry({revisions:[rev(3,{restoredFrom:{revisionNo:1}})]}),entry({revisions:Array.from({length:101},(_,i)=>rev(101-i)),currentRevisionNo:101})];
 for(const e of bad){const h=harness({result:{status:'ok',entry:e}});const r=await h.list();assert.equal(r.status,503,JSON.stringify(e).slice(0,160));assert.equal('entry' in r.body,false);assert.ok(h.events.includes('rollback'));}
 for(const result of [{status:'ok'},{status:'stale'},{status:'not_found',extra:1},'ok',[]])assert.equal((await harness({result}).list()).status,503);
});
test('restore: read-committed write, boundary check, one RPC call with the session actor, outcome reported',async()=>{
 const h=harness();const r=await h.restore();assert.equal(r.status,200);
 assert.deepEqual(r.body,{ok:true,clientId:'hollobiz',entryId,result:'restored',revisionNo:4});
 assert.deepEqual(h.events,['lock','connect','begin-rc','restore-acl','restore','db-commit','central-commit']);
 assert.equal((await harness({result:{status:'ok',result:'already_done',revisionNo:4}}).restore()).body.result,'already_done');
});
test('restore: refusals map to fixed codes and reasons; no stored text leaves the server',async()=>{
 const cases=[[{status:'not_found'},404,{ok:false,code:'KNOWLEDGE_NOT_FOUND'}],[{status:'invalid'},422,{ok:false,code:'KNOWLEDGE_RESTORE_REJECTED'}],
  [{status:'stale',reason:'revision',currentRevisionNo:5},409,{ok:false,code:'KNOWLEDGE_RESTORE_STALE',reason:'revision',currentRevisionNo:5}],
  ...['status','category','duplicate'].map(reason=>[{status:'stale',reason},409,{ok:false,code:'KNOWLEDGE_RESTORE_STALE',reason,currentRevisionNo:null}]),
  ...['revision','same'].map(reason=>[{status:'not_restorable',reason},422,{ok:false,code:'KNOWLEDGE_NOT_RESTORABLE',reason}])];
 for(const [result,http,body] of cases){const r=await harness({result}).restore();assert.equal(r.status,http,JSON.stringify(result));assert.deepEqual(r.body,body);}
 for(const result of [{status:'ok',result:'restored',revisionNo:5},{status:'ok',result:'restored'},{status:'ok',result:'approved',revisionNo:4},{status:'stale',reason:'revision',currentRevisionNo:3},{status:'stale',reason:'revision'},{status:'stale',reason:'other'},{status:'not_restorable',reason:'duplicate'},{status:'closed'},'ok'])
  {const r=await harness({result}).restore();assert.equal(r.status,503,JSON.stringify(result));assert.deepEqual(r.body,{ok:false,code:'KNOWLEDGE_RESTORE_UNAVAILABLE'});}
});
test('legacy provisioning allowed; suspended, new provisioning and denied binding stop before connecting',async()=>{
 assert.equal((await harness({state:'provisioning'}).restore()).status,200);
 for(const options of [{state:'suspended'},{id:'new_client',state:'provisioning'},{id:'new_client',denyBinding:true}])for(const op of ['list','restore']){const h=harness(options);assert.equal((await h[op]()).status,409);assert.ok(!h.events.includes('connect'));}
});
test('root required before any write; writer, restore boundary or identity failure never calls the RPCs',async()=>{
 for(const op of ['list','restore'])for(const options of [{noAuth:true},{revokeAt:2},{revokeAt:3}]){const h=harness(options);assert.equal((await h[op]()).status,401);assert.ok(!h.events.includes('restore')&&!h.events.includes('list'));}
 for(const op of ['list','restore'])for(const options of [{writerAcl:true},{restoreAcl:true},{foreignIdentity:true}]){const h=harness(options);assert.equal((await h[op]()).status,503);assert.ok(!h.events.includes('restore')&&!h.events.includes('list'));assert.ok(h.events.includes('rollback'));}
 for(const options of [{readError:true},{dbCommit:true},{centralCommit:true}])assert.equal((await harness(options).restore()).status,503);
});
test('origin, content type, size and JSON checked before any database work; body refuses extras and bad shapes',async()=>{
 const h=harness();
 for(const op of ['list','restore']){assert.equal((await h[op](undefined,{origin:'https://foreign.test'})).status,403);assert.equal((await h[op](undefined,{'content-type':'text/plain'})).status,415);assert.equal((await h[op](undefined,{},' '.repeat(4097))).status,413);assert.equal((await h[op](undefined,{},'{')).status,400);}
 for(const v of [listInput({actor}),listInput({entryId:'bad'}),listInput({clientId:'pg_bad'}),{clientId:'hollobiz'}])assert.equal((await h.list(v)).status,400,JSON.stringify(v));
 for(const v of [restoreInput({actor}),restoreInput({restoreRevisionNo:3}),restoreInput({restoreRevisionNo:4}),restoreInput({restoreRevisionNo:0}),restoreInput({expectedRevisionNo:1.5}),restoreInput({expectedRevisionNo:2**31}),restoreInput({requestId:'x'}),restoreInput({entryId:'ABCDEF00-0000-4000-8000-000000000050'}),restoreInput({expectedRevisionNo:'3'})])assert.equal((await h.restore(v)).status,400,JSON.stringify(v));
 assert.deepEqual(h.events,[]);
});
test('server SQL bodies match the committed migration exactly; grants list is closed; restore appends only',()=>{
 const src=fs.readFileSync(new URL('../../app/_lib/client-conversation-writer.ts',import.meta.url),'utf8'),sql=fs.readFileSync(new URL('./knowledge-v1/27-knowledge-restore.sql',import.meta.url),'utf8');
 const constant=name=>JSON.parse(src.match(new RegExp(`const ${name} = ("(?:[^"\\\\]|\\\\.)*");`))[1]);
 const fn=sig=>{const s=sql.indexOf(`create function ai_knowledge.${sig}(`),b=sql.indexOf('as $$',s)+5;return sql.slice(b,sql.indexOf('$$;',b));};
 assert.equal(constant('KNOWLEDGE_REVISIONS_BODY'),fn('read_knowledge_revisions_v1'));
 assert.equal(constant('KNOWLEDGE_RESTORE_BODY'),fn('restore_knowledge_revision_v1'));
 assert.ok(!/\b(insert into|update ai_knowledge|delete from|truncate|pg_advisory|ai_billing)\b/i.test(fn('read_knowledge_revisions_v1')));
 const body=fn('restore_knowledge_revision_v1');
 assert.ok(!/delete from|truncate|ai_billing|change_requests|change_items|approval_events|conversation_messages|update ai_knowledge\.knowledge_revisions|update ai_knowledge\.categories/i.test(body));
 assert.match(body,/pg_advisory_xact_lock\(hashtextextended\('ai_knowledge:learning-mutation:v1:'\|\|p_client,0\)\)/);
 assert.match(body,/current_setting\('transaction_isolation'\)<>'read committed'/);
 assert.match(body,/x\.current_revision_no=p_expected_revision;/);
 const block=src.slice(src.indexOf('const RESTORE_COLUMNS = ['),src.indexOf('] as const;',src.indexOf('const RESTORE_COLUMNS = [')));
 const listed=new Set();for(const m of block.matchAll(/\["(select|update|insert)",\{([^}]+)\}\]/g))for(const t of m[2].matchAll(/(\w+):\[([^\]]+)\]/g))for(const c of t[2].matchAll(/"(\w+)"/g))listed.add(`${t[1]}.${c[1]}.${m[1]}`);
 const granted=new Set();for(const m of sql.matchAll(/^grant (select|update|insert)\(([^)]+)\) on ai_knowledge\.(\w+) to __CLIENT_ID___restore_exec;$/gm))for(const c of m[2].split(','))granted.add(`${m[3]}.${c}.${m[1]}`);
 assert.equal(granted.size,52);assert.deepEqual([...listed].sort(),[...granted].sort());
 const restorer=src.slice(src.indexOf('export async function restoreKnowledgeRevision('));
 assert.match(restorer,/return parseKnowledgeRestoreResult\(rows\[0\]\.result,request\);\n  \},false\);/);
 assert.match(src.slice(src.indexOf('export async function readKnowledgeRevisions(')),/return parseKnowledgeRevisionsResult\(rows\[0\]\.result,request\);\n  \},true,true\);/);
});
