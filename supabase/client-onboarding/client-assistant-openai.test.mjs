import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {runInThisContext} from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url);
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const roles=['public','staff','admin','owner'];
const facts=roles.map((role,i)=>({entry_id:uuid(i+1),revision_no:1,title:role,content:`${role} 승인 정보`}));
const actor=uuid(99),question='승인 정보',model='gpt-6.2-sol';
const host='aws-0-ap-northeast-2.pooler.supabase.com',ca='fixture-ca',rootProject='a'.repeat(20),otherProject='b'.repeat(20),newProject='c'.repeat(20);
const projects={hollobiz:rootProject,cheongmaek:otherProject,new_tenant:newProject};
const uri=(id,project,password)=>`postgresql://${id}_billing_writer.${project}:${password}@${host}:5432/postgres?sslmode=verify-full&sslrootcert=/fixture/ca.pem`;
function harness(options={}){
 const id=options.id??'hollobiz',role=options.role??'staff',project=projects[id],events=[],reserves=[],finishes=[],connections=[],requests=[],claims=[];
 const abort=new AbortController(),env={SUPABASE_URL_HOLLOBIZ:`https://${rootProject}.supabase.co`,SUPABASE_URL_CHEONGMAEK:`https://${otherProject}.supabase.co`,NEXT_PUBLIC_SUPABASE_URL:`https://${rootProject}.supabase.co`,SUPABASE_DB_URL_HOLLOBIZ:uri('hollobiz',rootProject,'a'.repeat(64)),SUPABASE_DB_URL_CHEONGMAEK:uri('cheongmaek',otherProject,'b'.repeat(64)),OPENAI_API_KEY_HOLLOBIZ:'sk-fixture-hollobiz',OPENAI_API_KEY_CHEONGMAEK:'sk-fixture-cheongmaek',OPENAI_MODEL_HOLLOBIZ:model,OPENAI_MODEL_CHEONGMAEK:model,OPENAI_API_KEY_NEW_TENANT:'sk-fixture-new_tenant'};
 if(options.unsupportedModel)env[`OPENAI_MODEL_${id.toUpperCase()}`]='unsupported';
 if(options.sharedKey)env.OPENAI_API_KEY_CHEONGMAEK=env.OPENAI_API_KEY_HOLLOBIZ;
 if(options.missingKey)delete env[`OPENAI_API_KEY_${id.toUpperCase()}`];
 const binding={id,project,host,ca,password:'d'.repeat(64)};
 const runtime={id,project,host,ca,writerPassword:'c'.repeat(64),managerPassword:'e'.repeat(64),publishableKey:'sb_publishable_fixture',apiKey:'sk-fixture-new_tenant',model};
 let authReads=0,locks=0,locked=false,gateReads=0,knowledgeReads=0,providerCalls=0,revision=1;
 const auth={auth:{async getUser(){authReads++;return {data:{user:options.noUser?null:{id:options.actorAt===authReads?uuid(100):actor,email:options.root?'root@example.invalid':'customer@example.invalid',email_confirmed_at:'now',is_anonymous:false,app_metadata:{provider:'google'}}},error:null};}},async rpc(name,args){assert.equal(name,'hollobiz_client_access_v1');claims.push(args.p_claim);const revoked=options.revokeFrom&&authReads>=options.revokeFrom;return {data:{ok:true,memberships:revoked?[]:[{clientId:options.foreign?'foreign':id,displayName:'검증',role:options.roleFrom&&authReads>=options.roleFrom?(role==='owner'?'staff':'owner'):role}]},error:null};}};
 const postgres=opts=>{
  assert.equal(opts.ssl.rejectUnauthorized,true);assert.equal(opts.ssl.servername,host);
  const billing=opts.username.includes('_billing_writer.');
  assert.equal(opts.username,`${id}_${billing?'billing_writer':'knowledge_read'}.${project}`);
  if(billing)connections.push({username:opts.username,password:opts.password,ca:opts.ssl.ca});
  const sql=async(parts,...values)=>{
   const statement=parts.join('?').trim();
   if(statement.startsWith('begin ')||statement.startsWith('set local ')||statement==='commit'||statement==='rollback')return [];
   if(!billing){
    if(statement.includes('current_user=? and session_user=current_user'))return [{allowed:true}];
    if(statement.includes('reader_identity_v1()'))return [{client_id:id}];
    if(statement.includes('select count(*)=2'))return [{allowed:true}];
    if(statement.includes('from ai_knowledge.read_approved_entries_v1(')){
     assert.ok(locked);knowledgeReads++;events.push('knowledge');assert.equal(values[0],id);
     if(options.changeBeforeSend&&knowledgeReads===2)revision++;
     return facts.slice(0,roles.indexOf(values[1])+1).map(x=>({...x,revision_no:revision}));
    }
    if(statement.includes('select ai_knowledge.search_learning_candidates_v1(')){
     assert.equal(values[0],id);const candidates=facts.slice(0,roles.indexOf(values[1])+1).map(f=>({entryId:f.entry_id,categoryId:uuid(90),revisionNo:revision,matchedTokens:1,titleTokens:0}));
     return [{result:{status:'ok',coverage:'candidate_only',candidateCount:candidates.length,truncated:false,queryTokenCount:1,candidates}}];
    }
   }else{
    if(statement.startsWith('select current_user::text'))return [{allowed:!options.badBillingRole}];
    if(statement.startsWith('select exists(select 1 from pg_proc'))return [{allowed:true}];
    if(statement.startsWith('select ai_billing.inspect_installation_v1()'))return [{result:{identity:true,tables:true,isolated:true}}];
    if(statement.startsWith('select ai_billing.reserve_request(')){
     assert.ok(locked);assert.equal(values[1],id);assert.equal(values[2],actor);assert.equal(values[3],'json');reserves.push(values);events.push('reserve');return [{decision:options.budget??'RESERVED'}];
    }
    if(statement.startsWith('select pg_advisory_xact_lock(')){assert.ok(!locked);return [];}
    if(statement.startsWith('select ai_billing.finalize_request(')){
     assert.ok(!locked);assert.equal(values[0],reserves[0][0]);assert.equal(values[1],id);finishes.push(values);events.push('finish');if(options.finishFails)throw Error('fixture failure');return [{request_id:values[0]}];
    }
   }
   throw Error('unexpected mock SQL '+statement.slice(0,100));
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const stubs={
  'client-auth-config':{getClientAuthConfig:()=>({url:'https://central.invalid',key:'fake',origin:'https://local.invalid',email:'root@example.invalid'}),clientAuthCookieOptions:()=>({name:'client-cookie'})},
  'admin-client-runtime-state':{withRuntimeLock:async(client,work)=>{assert.equal(client,id);assert.ok(!locked);locks++;locked=true;events.push('lock');try{const result=await work(async(parts,...values)=>{assert.ok(locked);assert.match(parts.join('?'),/^select platform\.authorize_client_knowledge_config_v1\(/);assert.equal(values[0],id);gateReads++;return [{allowed:!options.notReady&&!(options.configDenyFrom&&gateReads>=options.configDenyFrom)}];});if(options.commitFailure&&locks===1)throw Error('fixture central commit lost');return result;}finally{locked=false;events.push('unlock');}}},
  'client-budget-input':{isBudgetClient:v=>v==='hollobiz'||v==='cheongmaek'},
  'new-client-runtime':{resolveNewClientRuntime:client=>({...runtime,id:client,project:options.foreignRuntime?'foreign':runtime.project}),createNewClientRuntimeConnection:(r,kind)=>{assert.equal(kind,'writer');assert.equal(r.id,id);return postgres({username:`${id}_billing_writer.${r.project}`,password:r.writerPassword,ssl:{ca:r.ca,rejectUnauthorized:true,servername:r.host}});}},
  'new-client-binding':{runtimeFingerprint:r=>r.project===project?'f'.repeat(64):null},
 };
 const modules=new Map(),crypto=nativeRequire('node:crypto');
 const fetchMock=async(url,init)=>{
  assert.ok(!locked);providerCalls++;events.push('provider');assert.equal(url,'https://api.openai.com/v1/responses');assert.equal(init.headers.Authorization,`Bearer sk-fixture-${id}`);assert.equal(init.redirect,'error');assert.equal(init.cache,'no-store');
  const body=JSON.parse(init.body),input=JSON.parse(body.input);requests.push(body);assert.equal(body.model,model);assert.equal(body.max_output_tokens,1024);assert.equal(body.store,false);assert.equal(body.text.format.strict,true);assert.equal(body.service_tier,'default');assert.ok(!('tools' in body)&&!('stream' in body)&&!('previous_response_id' in body));assert.deepEqual(input.conversation_context,[]);assert.deepEqual(input.approved_entries.map(x=>x.entryId),facts.slice(0,roles.indexOf(role)+1).map(x=>x.entry_id));
  if(options.rotateWriter){const key=`SUPABASE_DB_URL_${id.toUpperCase()}`;env[key]=uri(id,project,'f'.repeat(64));}
  if(options.rotateKey)env[`OPENAI_API_KEY_${id.toUpperCase()}`]='sk-rotated';
  if(options.changed)revision++;
  if(options.abortProvider)abort.abort();
  if(options.networkError)throw Error('private network error');
  if(options.httpError)return new Response('provider secret error',{status:options.httpError});
  if(options.malformed)return new Response('not json',{headers:{'content-type':'application/json'}});
  if(options.oversized)return new Response('x'.repeat(512*1024+1),{headers:{'content-type':'application/json'}});
  const raw=options.raw??JSON.stringify({mode:'grounded',answer:'승인된 답변',citations:[{entry_id:facts[0].entry_id,revision_no:1,quote:facts[0].content}]});
  return Response.json({id:'fixture_response',status:options.incomplete?'incomplete':'completed',model:options.wrongModel?'foreign-model':model,service_tier:'default',usage:options.noUsage?null:{input_tokens:100,output_tokens:5,total_tokens:105,input_tokens_details:{cached_tokens:0,cache_write_tokens:0}},output:[{type:'message',role:'assistant',content:[options.refusal?{type:'refusal',refusal:'private refusal'}:{type:'output_text',text:raw}]}]});
 };
 function load(name){
  if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const file=name==='route'?'../../app/api/client/assistant/route.ts':'../../app/_lib/'+name+'.ts';
  const compiled=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mockModule={exports:{}};modules.set(name,mockModule);
  runInThisContext('(function(require,module,exports,fetch,process,console){\n'+compiled.outputText+'\n})')(dep=>{
   if(dep==='server-only')return {};
   if(dep==='postgres')return postgres;
   if(dep==='@supabase/ssr')return {createServerClient:(_url,_key,opts)=>{assert.equal(opts.cookieOptions.name,'client-cookie');return auth;}};
   if(dep==='next/headers')return {cookies:async()=>({getAll:()=>[],set:()=>{throw Error('cookie write forbidden');}})};
   if(dep==='node:fs')return {lstatSync:()=>({isFile:()=>true}),readFileSync:()=>ca};
   if(dep==='node:crypto')return {...crypto,X509Certificate:class{ca=true;validFrom='2000-01-01';validTo='2099-01-01';}};
   if(dep.startsWith('@/app/_lib/'))return load(dep.slice('@/app/_lib/'.length));
   if(dep.startsWith('node:'))return nativeRequire(dep);
   throw Error('unexpected import '+dep);
  },mockModule,mockModule.exports,fetchMock,{env},{error(){}});
  return mockModule.exports;
 }
 const reader=load('client-knowledge-reader');reader.resolveKnowledgeReader=()=>({...binding});
 const service=load('client-assistant-openai');
 return {reserves,finishes,connections,requests,claims,events,abort,env,load,run:(m=question,c=id)=>service.generateClientAssistantReply(c,m,abort.signal),route:(body,headers={'origin':'https://local.invalid','content-type':'application/json'})=>load('route').POST(new Request('https://local.invalid/api/client/assistant',{method:'POST',headers,body:typeof body==='string'?body:JSON.stringify(body),signal:abort.signal})),counts:()=>({providerCalls,knowledgeReads,locks,authReads,gateReads})};
}
for(const role of roles)test(`customer ${role}: actual scoped reader and billing ledger, one provider call`,async()=>{
 const h=harness({role});const r=await h.run();assert.equal(r.ok,true);assert.deepEqual(Object.keys(r),['ok','clientId','text']);assert.match(r.text,/승인된 답변/);assert.ok(!r.text.includes('sk-fixture'));assert.equal(h.reserves.length,1);assert.equal(h.finishes.length,1);assert.equal(h.finishes[0][3],'estimated');assert.equal(h.finishes[0][10],250000);assert.equal(h.counts().providerCalls,1);assert.equal(h.counts().knowledgeReads,3);assert.equal(h.counts().authReads,9);assert.deepEqual(h.claims,Array(9).fill(false));assert.ok(h.events.indexOf('reserve')<h.events.indexOf('provider'));assert.ok(h.events.indexOf('provider')<h.events.indexOf('finish'));assert.ok(h.events.lastIndexOf('knowledge')>h.events.indexOf('finish'));assert.deepEqual(h.connections[0],h.connections[1]);
});
test('independent second tenant and new tenant runtime binding',async()=>{for(const id of ['cheongmaek','new_tenant']){const h=harness({id});assert.equal((await h.run()).ok,true);assert.equal(h.reserves[0][1],id);assert.equal(h.counts().providerCalls,1);assert.deepEqual(h.connections[0],h.connections[1]);}});
test('not ready, root, no session, foreign membership and foreign runtime never reserve or send',async()=>{for(const opts of [{notReady:true},{root:true},{noUser:true},{foreign:true},{id:'new_tenant',foreignRuntime:true}]){const h=harness(opts);assert.equal((await h.run()).ok,false);assert.equal(h.reserves.length,0);assert.equal(h.counts().providerCalls,0);}});
test('bad model, missing or shared key and all three budget denials prevent provider',async()=>{for(const opts of [{unsupportedModel:true},{missingKey:true},{sharedKey:true},{budget:'BUDGET_UNCONFIGURED'},{budget:'BUDGET_EXCEEDED'},{budget:'BUDGET_UNRESOLVED'}]){const h=harness(opts);const r=await h.run();assert.equal(r.ok,false);if(opts.budget)assert.equal(r.code,opts.budget);assert.equal(h.counts().providerCalls,0);assert.equal(h.finishes.length,0);}});
test('restricted billing role and uncertain central commit fail closed',async()=>{for(const opts of [{badBillingRole:true},{commitFailure:true}]){const h=harness(opts);assert.equal((await h.run()).ok,false);assert.equal(h.counts().providerCalls,0);assert.equal(h.finishes.length,0);if(opts.commitFailure)assert.equal(h.reserves.length,1);}});
test('post-reservation changes before send: no provider, settlement does not fake zero usage',async()=>{for(const opts of [{revokeFrom:4},{actorAt:4},{roleFrom:4},{changeBeforeSend:true},{configDenyFrom:3}]){const h=harness(opts);assert.equal((await h.run()).ok,false);assert.equal(h.reserves.length,1);assert.equal(h.counts().providerCalls,0);assert.equal(h.finishes.length,1);assert.equal(h.finishes[0][3],'unavailable');assert.equal(h.finishes[0][13],'REQUEST_NOT_SENT');}});
test('post-provider approval, actor, role or central configuration changes suppress answer after settlement',async()=>{for(const opts of [{changed:true},{revokeFrom:7},{actorAt:7},{roleFrom:7},{configDenyFrom:5}]){const h=harness(opts);assert.equal((await h.run()).ok,false);assert.equal(h.counts().providerCalls,1);assert.equal(h.finishes.length,1);assert.equal(h.finishes[0][3],'estimated');}});
test('rotated legacy writer or provider key cannot move settlement or release answer',async()=>{for(const opts of [{rotateWriter:true},{rotateKey:true}]){const h=harness(opts);assert.equal((await h.run()).ok,false);assert.equal(h.counts().providerCalls,1);assert.equal(h.finishes.length,1);assert.deepEqual(h.connections[0],h.connections[1]);assert.equal(h.connections[0].password,'a'.repeat(64));}});
test('fabricated, higher-role and wrong-revision citations never release text',async()=>{for(const citation of [{entry_id:uuid(98),revision_no:1,quote:'fake'},{entry_id:facts[3].entry_id,revision_no:1,quote:facts[3].content},{entry_id:facts[0].entry_id,revision_no:2,quote:facts[0].content},{entry_id:facts[0].entry_id,revision_no:1,quote:'fake'}]){const h=harness({raw:JSON.stringify({mode:'grounded',answer:'secret',citations:[citation]})});assert.equal((await h.run()).code,'ANSWER_EVIDENCE_INVALID');assert.equal(h.finishes.length,1);assert.equal(h.counts().providerCalls,1);}});
test('incomplete, refusal, malformed, oversized, foreign model and provider errors settle once without output',async()=>{for(const opts of [{incomplete:true},{refusal:true},{malformed:true},{oversized:true},{wrongModel:true},{networkError:true},{httpError:429},{httpError:500}]){const h=harness(opts);const r=await h.run();assert.equal(r.ok,false);assert.equal(h.finishes.length,1);assert.equal(h.counts().providerCalls,1);assert.ok(!JSON.stringify(r).includes('secret'));}});
test('unknown usage stays unavailable; failure to settle blocks answer',async()=>{const a=harness({noUsage:true});assert.equal((await a.run()).ok,true);assert.equal(a.finishes[0][3],'unavailable');const b=harness({finishFails:true});assert.equal((await b.run()).code,'BILLING_FINISH_FAILED');assert.equal(b.finishes.length,1);assert.equal(b.counts().providerCalls,1);});
test('aborted before admission or after provider stops release without retry',async()=>{const a=harness();a.abort.abort();assert.equal((await a.run()).code,'REQUEST_ABORTED');assert.equal(a.reserves.length,0);const b=harness({abortProvider:true});assert.equal((await b.run()).code,'REQUEST_ABORTED');assert.equal(b.finishes.length,1);assert.equal(b.counts().providerCalls,1);});
test('customer POST rejects origin, content type, malformed and privileged body fields before reserve',async()=>{const h=harness();const headers={'origin':'https://local.invalid','content-type':'application/json'};const data={clientId:'hollobiz',message:question};for(const [body,head,status] of [[data,{...headers,origin:'https://foreign.invalid'},403],[data,{...headers,'content-type':'text/plain'},415],[{...data,role:'owner'},headers,400],[{...data,actorId:actor},headers,400],[{...data,model:'override'},headers,400],[{...data,messages:[]},headers,400],[{clientId:'hollobiz',message:[question]},headers,400],['{',headers,400],['x'.repeat(32769),headers,400]]){assert.equal((await h.route(body,head)).status,status);}assert.equal(h.reserves.length,0);assert.equal(h.counts().providerCalls,0);});
test('customer POST returns only safe no-store answer and denies not-ready',async()=>{const a=harness();const r=await a.route({clientId:'hollobiz',message:question});assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'private, no-store');assert.deepEqual(Object.keys(await r.json()),['ok','clientId','text']);const b=harness({notReady:true});assert.equal((await b.route({clientId:'hollobiz',message:question})).status,503);assert.equal(b.reserves.length,0);});
test('existing admin billing signature still reserves and settles using original default resolver',async()=>{const h=harness();const ledger=h.load('admin-billing-ledger'),lock=h.load('admin-client-runtime-state');const result=await lock.withRuntimeLock('hollobiz',()=>ledger.startAdminBillingRequest('hollobiz',actor,'json',model));assert.equal(result.ok,true);assert.equal(await result.billing.finish({status:'failed',reason:'FIXTURE_ONLY'}),true);assert.equal(h.reserves.length,1);assert.equal(h.finishes.length,1);assert.equal(h.counts().providerCalls,0);assert.deepEqual(h.connections[0],h.connections[1]);});
test('billing binding for another customer cannot open reservation connection',async()=>{const h=harness();const ledger=h.load('admin-billing-ledger'),binding=h.load('client-billing-db').resolveLegacyBillingBinding('cheongmaek');const result=await ledger.startAdminBillingRequest('hollobiz',actor,'json',model,undefined,binding);assert.deepEqual(result,{ok:false,code:'BILLING_START_FAILED'});assert.equal(h.connections.length,0);assert.equal(h.reserves.length,0);});
