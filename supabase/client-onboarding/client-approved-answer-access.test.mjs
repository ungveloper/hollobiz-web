import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {runInThisContext} from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url);
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const roles=['public','staff','admin','owner'];
const facts=roles.map((role,i)=>({entry_id:uuid(i+1),revision_no:1,title:role,content:`${role} 검증용 정보`}));
const actor=uuid(99),query='검증용 정보';
function harness(options={}){
 const id=options.id??'hollobiz',role=options.role??'staff',events=[],claims=[],gates=[],sqlCalls=[],abort=new AbortController();
 const config={id,project:'project-'+id,host:'host-'+id,ca:'ca-'+id,password:'reader-secret'};
 let authReads=0,rpcReads=0,configReads=0,readerResolves=0,dbReads=0,opened=0,locks=0,lockHeld=false;
 const modules=new Map();
 const auth={auth:{async getUser(){authReads++;events.push('auth');const user={id:actor,email:'customer@example.invalid',email_confirmed_at:'now',is_anonymous:false,app_metadata:{provider:'google'},...options.user,...(options.actorChangeAt===authReads?{id:uuid(100)}:{})};return {data:{user:options.noUser?null:user},error:options.authError??null};}},async rpc(name,args){rpcReads++;claims.push(args.p_claim);assert.equal(name,'hollobiz_client_access_v1');events.push('membership');return {error:options.rpcError??null,data:options.memberships??{ok:true,memberships:rpcReads===options.revokeAt?[]:[{clientId:options.otherTenant?'other_tenant':id,displayName:'검증',role:rpcReads===options.roleChangeAt?(role==='owner'?'staff':'owner'):role}]}};}};
 const postgres=opts=>{
  opened++;assert.equal(opts.username,`${id}_knowledge_read.${config.project}`);assert.equal(opts.ssl.rejectUnauthorized,true);assert.equal(opts.password,'reader-secret');
  const sql=async(parts,...values)=>{
   const statement=parts.join('?');sqlCalls.push({statement,values});
   if(statement.startsWith('begin ')||statement.startsWith('set local ')||statement==='commit'||statement==='rollback')return [];
   if(statement.includes('current_user=? and session_user=current_user'))return [{allowed:!options.badDbRole}];
   if(statement.includes('reader_identity_v1()'))return [{client_id:options.badDbTenant?'other_tenant':id}];
   if(statement.includes('select count(*)=2'))return [{allowed:!options.badAcl}];
   if(statement.includes('from ai_knowledge.read_approved_entries_v1(')){
    dbReads++;events.push('approved');assert.equal(values[0],id);assert.equal(values[2],null);assert.equal(values[3],50);
    if(options.abortRead)abort.abort();if(options.readError)throw Error('SENSITIVE_DB_ERROR');
    if(options.overflow)return Array.from({length:50},(_,i)=>({...facts[0],entry_id:uuid(i+1)}));
    return facts.slice(0,roles.indexOf(values[1])+1);
   }
   if(statement.includes('select ai_knowledge.search_learning_candidates_v1(')){
    events.push('lexical');assert.equal(values[0],id);assert.equal(values[3],10);
    const candidates=facts.slice(0,roles.indexOf(values[1])+1).map(f=>({entryId:f.entry_id,categoryId:uuid(90),revisionNo:1,matchedTokens:1,titleTokens:0}));
    if(options.foreignHit)candidates.push({entryId:uuid(98),categoryId:uuid(90),revisionNo:1,matchedTokens:1,titleTokens:0});
    return [{result:{status:'ok',coverage:'candidate_only',candidateCount:candidates.length,truncated:false,queryTokenCount:1,candidates}}];
   }
   throw Error('UNEXPECTED_SQL');
  };
  sql.release=async()=>{};
  return {reserve:async()=>sql,end:async()=>{}};
 };
 const stubs={
  'client-auth-config':{getClientAuthConfig:()=>options.noAuthConfig?null:{url:'https://central.invalid',key:'fake',origin:'https://local.invalid',email:'root@example.invalid'},clientAuthCookieOptions:()=>({name:'client-cookie'})},
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{locks++;events.push('lock');assert.equal(client,id);lockHeld=true;try{const result=await work(async(parts,...values)=>{assert.ok(lockHeld);assert.match(parts.join('?'),/^select platform\.authorize_client_knowledge_config_v1\(/);gates.push(values);configReads++;return [{allowed:configReads!==options.denyConfigAt}];});if(options.commitFailure)throw Error('SENSITIVE_COMMIT_ERROR');if(options.abortCommit)abort.abort();return result;}finally{lockHeld=false;events.push('unlock');}}},
  'client-budget-input':{isBudgetClient:v=>v==='hollobiz'||v==='cheongmaek'},
  'new-client-runtime':{resolveNewClientRuntime:client=>options.noRuntime?null:{...config,id:client,project:options.wrongProject?'foreign':config.project,model:'model'}},
  'new-client-binding':{runtimeFingerprint:()=>options.noFingerprint?null:'f'.repeat(64)},
 };
 function load(name){
  if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const source=fs.readFileSync(new URL('../../app/_lib/'+name+'.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mockModule={exports:{}};modules.set(name,mockModule);
  runInThisContext('(function(require,module,exports,fetch){\n'+compiled.outputText+'\n})')(dep=>{
   if(dep==='server-only')return {};
   if(dep==='postgres')return postgres;
   if(dep==='@supabase/ssr')return {createServerClient:(_url,_key,opts)=>{assert.equal(opts.cookieOptions.name,'client-cookie');opts.cookies.setAll([{name:'x',value:'y',options:{}}]);return auth;}};
   if(dep==='next/headers')return {cookies:async()=>({getAll:()=>[],set:()=>{throw Error('COOKIE_WRITE_FORBIDDEN');}})};
   if(dep.startsWith('@/app/_lib/'))return load(dep.slice('@/app/_lib/'.length));
   if(dep.startsWith('node:'))return nativeRequire(dep);
   throw Error('IMPORT_FORBIDDEN '+dep);
  },mockModule,mockModule.exports,()=>{throw Error('PROVIDER_FORBIDDEN');});
  return mockModule.exports;
 }
 const reader=load('client-knowledge-reader');
 reader.resolveKnowledgeReader=client=>{assert.equal(client,id);readerResolves++;return options.noReader?null:{...config,id:options.wrongReader?'foreign':id,password:readerResolves===options.rotateAt?'rotated':config.password};};
 const api=load('client-approved-answer-access');
 return {api,reader,authModule:load('client-supabase-auth'),answer:load('approved-answer-context'),config,events,gates,claims,sqlCalls,abort,run:(message=query,client=id)=>api.readAuthorizedClientAnswerContext(client,message,abort.signal),counts:()=>({authReads,rpcReads,dbReads,opened,locks,configReads})};
}
for(const role of roles)test(`verified ${role} scope reaches both actual reader RPCs; no other role or history`,async()=>{
 const h=harness({role});const r=await h.run();assert.equal(r.ok,true);assert.equal(r.actorId,actor);assert.equal(r.role,role);assert.equal(r.clientId,'hollobiz');
 const p=JSON.parse(r.answerInput);assert.deepEqual(p.conversation_context,[]);assert.deepEqual(p.approved_entries.map(x=>x.entryId),facts.slice(0,roles.indexOf(role)+1).map(x=>x.entry_id));
 assert.deepEqual(p.lexical_search.candidates.map(x=>x.entryId),p.approved_entries.map(x=>x.entryId));
 const queries=h.sqlCalls.filter(x=>/from ai_knowledge.read_approved_entries_v1\(|select ai_knowledge.search_learning_candidates_v1\(/.test(x.statement));assert.deepEqual(queries.map(x=>x.values.slice(0,2)),[['hollobiz',role],['hollobiz',role]]);
 assert.deepEqual(h.claims,[false,false,false]);assert.deepEqual(h.gates,[['hollobiz',null,null,null],['hollobiz',null,null,null]]);
 assert.deepEqual(h.events,['auth','membership','lock','auth','membership','approved','lexical','auth','membership','unlock']);assert.equal(h.sqlCalls.filter(x=>x.statement==='begin isolation level repeatable read read only').length,1);
 assert.ok(!JSON.stringify(r).includes('reader-secret'));
 if(role!=='owner')assert.equal(h.answer.renderVerifiedAnswer(JSON.stringify({mode:'grounded',answer:'x',citations:[{entry_id:uuid(4),revision_no:1,quote:facts[3].content}]}),r.answerInput),null);
});
test('malformed client and message, role-shaped body and old history rejected before auth',async()=>{const h=harness();for(const [m,id] of [[query,'pg_test'],[query,'UPPER'],[{role:'owner',text:query},'hollobiz'],[[{role:'user',text:query}],'hollobiz'],['\0','hollobiz'],['가'.repeat(4001),'hollobiz']])assert.deepEqual(await h.run(m,id),{ok:false,code:'INVALID_REQUEST'});assert.equal(h.counts().authReads,0);});
test('missing, anonymous, unverified, root, non-Google and malformed user never lock or read',async()=>{for(const options of [{noAuthConfig:true},{noUser:true},{authError:true},{user:{is_anonymous:true}},{user:{email_confirmed_at:null}},{user:{email:'root@example.invalid'}},{user:{app_metadata:{provider:'email'}}},{user:{id:'not-uuid'}}]){const h=harness(options);assert.equal((await h.run()).ok,false);assert.equal(h.counts().locks,0);assert.equal(h.counts().opened,0);}});
test('foreign, missing, duplicate and invalid memberships deny before locking',async()=>{for(const options of [{otherTenant:true},{rpcError:true},{revokeAt:1},{memberships:{ok:true,memberships:[{clientId:'hollobiz',displayName:'x',role:'owner'},{clientId:'hollobiz',displayName:'x',role:'staff'}]}},{role:'root'}]){const h=harness(options);assert.deepEqual(await h.run(),{ok:false,code:'ACCESS_DENIED'});assert.equal(h.counts().locks,0);assert.equal(h.counts().opened,0);}});
test('identity and role changes before read, including upgrade, deny with no reader',async()=>{for(const options of [{revokeAt:2},{roleChangeAt:2},{actorChangeAt:2},{role:'owner',roleChangeAt:2}]){const h=harness(options);assert.deepEqual(await h.run(),{ok:false,code:'ACCESS_DENIED'});assert.equal(h.counts().opened,0);}});
test('revocation, actor switch or role change after read returns no snapshot or secret',async()=>{for(const options of [{revokeAt:3},{roleChangeAt:3},{actorChangeAt:3}]){const h=harness(options);assert.deepEqual(await h.run(),{ok:false,code:'ACCESS_DENIED'});assert.equal(h.counts().dbReads,1);}});
test('missing or foreign reader and failed central config gate prevent tenant read',async()=>{for(const options of [{noReader:true},{wrongReader:true},{denyConfigAt:1}]){const h=harness(options);assert.deepEqual(await h.run(),{ok:false,code:'KNOWLEDGE_UNAVAILABLE'});assert.equal(h.counts().opened,0);}});
test('central config change and reader credential rotation after read fail closed',async()=>{for(const options of [{denyConfigAt:2},{rotateAt:2},{rotateAt:3}]){const h=harness(options);assert.deepEqual(await h.run(),{ok:false,code:'KNOWLEDGE_UNAVAILABLE'});assert.equal(h.counts().dbReads,1);}});
test('new client exact runtime binding on both checks, missing or foreign config denied',async()=>{const h=harness({id:'new_tenant'});assert.equal((await h.run()).ok,true);assert.deepEqual(h.gates,[['new_tenant','project-new_tenant','model','f'.repeat(64)],['new_tenant','project-new_tenant','model','f'.repeat(64)]]);for(const options of [{noRuntime:true},{wrongProject:true},{noFingerprint:true}]){const bad=harness({id:'new_tenant',...options});assert.equal((await bad.run()).ok,false);assert.equal(bad.counts().opened,0);}});
test('reader role, DB identity and private RPC ACL failures deny before snapshot',async()=>{for(const options of [{badDbRole:true},{badDbTenant:true},{badAcl:true}]){const h=harness(options);assert.deepEqual(await h.run(),{ok:false,code:'KNOWLEDGE_UNAVAILABLE'});assert.equal(h.counts().dbReads,0);}});
test('overflow, mismatched lexical candidate, read error and central commit failure return no data',async()=>{for(const options of [{overflow:true},{foreignHit:true},{readError:true},{commitFailure:true}]){const h=harness(options);assert.deepEqual(await h.run(),{ok:false,code:'KNOWLEDGE_UNAVAILABLE'});assert.equal(h.counts().dbReads,1);}});
test('aborted request before or during read returns no data',async()=>{const h=harness();h.abort.abort();assert.deepEqual(await h.run(),{ok:false,code:'REQUEST_ABORTED'});assert.equal(h.counts().authReads,0);const during=harness({abortRead:true});assert.deepEqual(await during.run(),{ok:false,code:'REQUEST_ABORTED'});assert.equal(during.counts().dbReads,1);const commit=harness({abortCommit:true});assert.deepEqual(await commit.run(),{ok:false,code:'REQUEST_ABORTED'});});
test('root comparison signature still owner only; invalid internal role never opens DB',async()=>{const h=harness();await assert.rejects(h.reader.readRoleScopedLearningContext(h.config,'root',query));assert.equal(h.counts().opened,0);const result=await h.reader.readLearningComparisonContext(h.config,query);assert.equal(result.snapshot.entries.length,4);assert.deepEqual(h.sqlCalls.filter(x=>/from ai_knowledge.read_approved_entries_v1\(|select ai_knowledge.search_learning_candidates_v1\(/.test(x.statement)).map(x=>x.values[1]),['owner','owner']);});
test('legacy client access return shape unchanged; identity lookup does not claim',async()=>{const h=harness();const a=await h.authModule.getClientAccess();assert.deepEqual(Object.keys(a),['email','memberships']);const b=await h.authModule.getClientAccessIdentity();assert.equal(b.userId,actor);assert.deepEqual(h.claims,[false,false]);});
