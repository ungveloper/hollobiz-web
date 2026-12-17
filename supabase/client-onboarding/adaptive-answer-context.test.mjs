import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {runInThisContext} from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url);
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const message='평일 진료시간',messages=[{role:'user',text:message}],actor=uuid(999),model='fixture-model';
const row={entryId:uuid(60),revisionNo:2,title:'진료시간',content:'평일 외래 진료는 오전 10시부터 시작합니다.'};
const hint={status:'ok',coverage:'candidate_only',candidateCount:1,truncated:false,queryTokenCount:1,candidates:[{entryId:row.entryId,categoryId:uuid(90),revisionNo:row.revisionNo,matchedTokens:1,titleTokens:1}]};
const candidate={coverage:'candidate_only',search:hint,entries:[row]};
const complete={snapshot:{entries:[row]},search:hint};
const miss={coverage:'candidate_only',search:{...hint,candidateCount:0,candidates:[]},entries:[]};
const raw=JSON.stringify({mode:'grounded',answer:'오전 10시부터 시작합니다.',citations:[{entry_id:row.entryId,revision_no:2,quote:row.content}]});
const label=/검색 후보 기반 · 전체 승인 지식이 아니며/;
const tooLarge=async()=>{throw Error('LEARNING_COMPARISON_TOO_LARGE');};
const forbidden=()=>{throw Error('unexpected call');};
function loader(stubs={},fetchMock=forbidden,env={}){
 const modules=new Map();
 function load(name){
  if(Object.hasOwn(stubs,name))return stubs[name];
  if(modules.has(name))return modules.get(name).exports;
  const source=fs.readFileSync(new URL('../../app/_lib/'+name+'.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});
  assert.equal(compiled.diagnostics.length,0);
  const mockModule={exports:{}};modules.set(name,mockModule);
  runInThisContext('(function(require,module,exports,fetch,process){\n'+compiled.outputText+'\n})')(id=>id==='server-only'?{}:id.startsWith('@/app/_lib/')?load(id.slice('@/app/_lib/'.length)):id==='postgres'?stubs.postgres:id.startsWith('node:')?nativeRequire(id):forbidden(),mockModule,mockModule.exports,fetchMock,{env});
  return mockModule.exports;
 }
 return load;
}
const pure=loader()('approved-answer-context');
const signal=()=>new AbortController().signal;
const adaptive=(v=candidate)=>pure.buildAdaptiveAnswerInput(messages,tooLarge,async()=>v,signal());
test('small complete input is byte-identical and never uses a candidate subset',async()=>{
 const actual=await pure.buildAdaptiveAnswerInput(messages,async()=>complete,forbidden,signal());assert.equal(actual,pure.buildApprovedAnswerInput(messages,complete));assert.doesNotMatch(pure.renderVerifiedAnswer(raw,actual),label);
});
test('only explicit read size overflow selects independently validated candidate coverage',async()=>{
 for(const code of ['LEARNING_COMPARISON_TOO_LARGE','KNOWLEDGE_RESULT_TOO_LARGE']){
  const actual=await pure.buildAdaptiveAnswerInput(messages,async()=>{throw Error(code);},async()=>candidate,signal());const v=JSON.parse(actual);
  assert.equal(v.knowledge_coverage,'candidate_only');assert.deepEqual(v.approved_entries,[row]);assert.deepEqual(v.lexical_search,hint);assert.match(pure.renderVerifiedAnswer(raw,actual),label);
 }
 for(const code of ['KNOWLEDGE_INVALID_RESULT','KNOWLEDGE_ROLE_INVALID','LEARNING_SEARCH_INVALID_RESULT','database failed'])await assert.rejects(pure.buildAdaptiveAnswerInput(messages,async()=>{throw Error(code);},forbidden,signal()),{message:code});
});
test('unusable or malformed candidates fail closed, no complete interpretation',async()=>{
 for(const status of ['not_queried','unsupported_query','unsupported_documents','overflow'])await assert.rejects(adaptive({coverage:'candidate_only',search:{status,coverage:'candidate_only'},entries:[]}));
 for(const v of [{...candidate,coverage:'complete'},{...candidate,entries:[]},{...candidate,entries:[{...row,revisionNo:1}]},{...candidate,entries:[{...row,content:'x'.repeat(65536)}]}])await assert.rejects(adaptive(v));
});
test('aborted overflow cannot start a second read',async()=>{
 const abort=new AbortController();await assert.rejects(pure.buildAdaptiveAnswerInput(messages,async()=>{abort.abort();throw Error('LEARNING_COMPARISON_TOO_LARGE');},forbidden,abort.signal));
});
test('zero hits stay candidate-only, not proof of absence; all allowed modes labeled',async()=>{
 const input=await adaptive(miss);assert.equal(JSON.parse(input).knowledge_coverage,'candidate_only');assert.equal(pure.renderVerifiedAnswer(raw,input),null);
 for(const [mode,answer] of [['general','일반 안내'],['insufficient','']])assert.match(pure.renderVerifiedAnswer(JSON.stringify({mode,answer,citations:[]}),input),label);
 assert.match(pure.APPROVED_ANSWER_INSTRUCTIONS,/Do not infer absence, completeness/);
});
test('candidate-only citation requires actual ID, revision, quote and matching candidate metadata',async()=>{
 const input=await adaptive();assert.match(pure.renderVerifiedAnswer(raw,input),label);
 for(const edit of [{entry_id:uuid(1)},{revision_no:1},{quote:'오전 9시'}]){const v=JSON.parse(raw);Object.assign(v.citations[0],edit);assert.equal(pure.renderVerifiedAnswer(JSON.stringify(v),input),null);}
 const v=JSON.parse(input);v.lexical_search.candidates[0].revisionNo=1;assert.equal(pure.renderVerifiedAnswer(raw,JSON.stringify(v)),null);
});
test('candidate rank truncation retained and never presented as exhaustive',async()=>{
 const entries=Array.from({length:10},(_,i)=>({...row,entryId:uuid(60+i)}));const search={...hint,candidateCount:18,truncated:true,candidates:entries.map(e=>({...hint.candidates[0],entryId:e.entryId}))};
 const input=await adaptive({coverage:'candidate_only',search,entries});assert.equal(JSON.parse(input).lexical_search.candidateCount,18);assert.equal(JSON.parse(input).lexical_search.truncated,true);assert.match(pure.renderVerifiedAnswer(raw,input),label);
});
// Actual role reader, answer admission, release and provider modules. DB/auth/ledger
// boundaries are deterministic mocks. No paid calls, network or persistent writes.
function harness(opts={}){
 const id='hollobiz',base={id,project:'fixture-project',host:'fixture-host',ca:'fixture-ca'},reader={...base,password:'reader'},writer={...base,password:'writer'},config={apiKey:'fixture-key',model};
 const events=[],requests=[],saved=[],finishes=[];let reservations=0,completeReads=0,candidateReads=0,authReads=0,locked=false,revision=2;
 const abort=new AbortController(),role=opts.role??'staff';
 const current=()=>({...row,revisionNo:revision});
 const dbRow=e=>({entry_id:e.entryId,revision_no:e.revisionNo,title:e.title,content:e.content});
 const postgres=()=>{
  let transaction=false,consistent=false;
  const sql=async(parts,...args)=>{
   const q=parts.join('?').trim();
   if(q.startsWith('begin ')){assert.ok(['begin isolation level repeatable read read only','begin read only'].includes(q));transaction=true;consistent=q==='begin isolation level repeatable read read only';return [];}
   assert.ok(transaction);
   if(q==='commit'||q==='rollback'){transaction=false;return [];}
   if(q.startsWith('set local '))return [];
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:true}];
   if(q.includes('reader_identity_v1()'))return [{client_id:id}];
   if(q.includes('select count(*)=2'))return [{allowed:!(opts.denyCandidateAcl&&q.includes('read_answer_candidates_v1'))}];
   if(q.includes('read_learning_catalog_v1')&&q.startsWith('select exists'))return [{allowed:true}];
   if(q.includes('select ai_knowledge.read_learning_catalog_v1('))return [{catalog:{categories:[],attributes:[]}}];
   if(q.includes('from ai_knowledge.read_approved_entries_v1(')){
    assert.ok(locked&&consistent);assert.equal(args[0],id);assert.equal(args[1],opts.customer?role:'owner');completeReads++;events.push('complete');
    if(opts.completeError)throw Error('fixture read failed');
    if(opts.switchToComplete&&completeReads>1)return [dbRow(current())];
    return Array.from({length:50},(_,i)=>dbRow({...row,entryId:uuid(i+1)}));
   }
   if(q.includes('select ai_knowledge.search_learning_candidates_v1(')){
    assert.ok(locked&&consistent);assert.equal(args[0],id);assert.equal(args[1],opts.customer?role:'owner');candidateReads++;events.push('search');
    if(opts.changeBeforeSend&&candidateReads===2)revision++;
    if(opts.changeAtFinal&&candidateReads===3)revision++;
    if(opts.unsupported)return [{result:{status:'overflow',coverage:'candidate_only'}}];
    if(opts.miss)return [{result:miss.search}];
    return [{result:{...hint,candidates:[{...hint.candidates[0],revisionNo:revision,titleTokens:opts.rankChanged&&candidateReads>=2?0:1}]}}];
   }
   if(q.includes('from ai_knowledge.read_answer_candidates_v1(')){
    assert.ok(locked&&consistent);assert.equal(args[0],id);assert.equal(args[1],opts.customer?role:'owner');assert.deepEqual(JSON.parse(args[2]),opts.miss?[]:[row.entryId]);events.push('hydrate');
    return opts.miss||opts.missingHydration?[]:[dbRow(current())];
   }
   throw Error('unexpected SQL');
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const withLock=async(client,work)=>{assert.equal(client,id);assert.ok(!locked);locked=true;try{return await work(async p=>p.join('').includes('client_runtime_state_v1')?[{status:'active'}]:[{allowed:!opts.notReady}]);}finally{locked=false;}};
 const reserve=()=>{reservations++;events.push('reserve');return {requestId:'fixture-request-'+reservations,finish:async outcome=>{finishes.push(outcome);events.push('finish');return true;}};};
 const stubs={postgres,
  'admin-client-runtime-state':{withRuntimeLock:withLock,admitAdminAssistant:async(client,user,mode,sig,before)=>withLock(client,async()=>{assert.equal(user,actor);const deny=await before(config,null);if(deny)return deny;return {ok:true,config,billing:reserve()};})},
  'client-budget-input':{isBudgetClient:v=>v===id},
  'new-client-runtime':{resolveNewClientRuntime:()=>null},'new-client-binding':{runtimeFingerprint:()=>null},
  'client-infrastructure':{getClientOpenAIConfig:()=>config},
  'client-billing-db':{resolveLegacyBillingBinding:()=>({...base,username:'fixture',password:'billing'})},
  'admin-billing-ledger':{startAdminBillingRequest:async(client,user)=>{assert.ok(locked);assert.equal(client,id);assert.equal(user,actor);return {ok:true,billing:reserve()};}},
  'openai-pricing':{ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS:1024,estimateAdminRequestReservation:()=>1000n,estimateOpenAIResponseCost:()=>({status:'estimated'})},
  'client-supabase-auth':{createClientAuth:async()=>({}),getClientAccessIdentity:async()=>({userId:actor,memberships:[{clientId:id,role:opts.revokeAt&&++authReads>=opts.revokeAt?'owner':role}]})},
  'client-conversation-writer':{resolveConversationWriter:()=>writer,checkConversationWriter:async()=>{},makeConversationTurn:()=>({token:'fixture-token'}),sameConversationWriter:(a,b)=>!!b&&Object.keys(a).every(k=>a[k]===b[k]),saveCompletedConversation:async(w,a,t,input,output,intent,billingId,draft)=>{assert.equal(w,writer);assert.equal(a,actor);assert.equal(draft,undefined);saved.push({output,intent});return 'SAVED';}},
  // The complete classifier must fail before the provider is called on large data.
  'learning-comparison-plan':{LEARNING_COMPARISON_PLAN_INSTRUCTIONS:'fixture',LEARNING_COMPARISON_PLAN_SCHEMA:{},parseComparedLearningPlan:forbidden},
  'learning-structure':{parseLearningCatalog:v=>v},
 };
 const mockFetch=async(url,init)=>{
  assert.ok(!locked);assert.equal(url,'https://api.openai.com/v1/responses');events.push('provider');const body=JSON.parse(init.body);requests.push(body);
  assert.equal(body.text.format.name,'approved_answer');assert.equal(body.max_output_tokens,1024);assert.equal(body.store,false);assert.match(body.instructions,/knowledge_coverage/);
  const input=JSON.parse(body.input);assert.equal(input.knowledge_coverage,'candidate_only');assert.deepEqual(input.approved_entries,opts.miss?[]:[current()]);
  if(opts.changed)revision++;
  const text=opts.raw??raw,data={status:'completed',model,service_tier:'default',usage:{input_tokens:10,output_tokens:2,total_tokens:12},output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]};
  if(body.stream)return new Response([{type:'response.output_text.delta',delta:text},{type:'response.completed',response:data}].map(v=>'data: '+JSON.stringify(v)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
  return Response.json(data);
 };
 const load=loader(stubs,mockFetch,{OPENAI_API_KEY_HOLLOBIZ:config.apiKey});load('client-knowledge-reader').resolveKnowledgeReader=()=>reader;
 const request={token:undefined,verifyRoot:async()=>true},preferences={clientId:id,minimumRole:'public'};
 return {events,requests,saved,finishes,counts:()=>({reservations,completeReads,candidateReads}),admin:()=>load('admin-assistant-openai').generateAdminAssistantReply(preferences,message,abort.signal,actor,request),stream:()=>load('admin-assistant-openai').streamAdminAssistantReply(preferences,messages,abort.signal,actor,request),customer:()=>load('client-assistant-openai').generateClientAssistantReply(id,message,abort.signal)};
}
test('large root JSON can answer target beyond first 50; classifier stays complete and unclassified',async()=>{
 const h=harness();const r=await h.admin();assert.equal(r.ok,true);assert.match(r.text,label);assert.equal(r.persistence.intent,'unclassified');assert.equal(h.requests.length,1);assert.equal(h.finishes.length,1);assert.equal(h.saved[0].intent,'unclassified');assert.match(h.saved[0].output,label);assert.deepEqual(h.counts(),{reservations:1,completeReads:4,candidateReads:3});
});
test('large root SSE releases only rendered verified candidate answer',async()=>{
 const h=harness();const r=await h.stream();assert.equal(r.ok,true);const body=await r.response.text();assert.match(body,label);assert.match(body,/"intent":"unclassified"/);assert.doesNotMatch(body,/"type":"error"/);assert.equal(h.requests.length,1);assert.equal(h.saved.length,1);
});
test('root JSON and SSE suppress candidate revision change before persistence',async()=>{
 const h=harness({changed:true});assert.equal((await h.admin()).code,'ANSWER_CONTEXT_CHANGED');assert.equal(h.saved.length,0);assert.equal(h.finishes.length,1);
 const s=harness({changed:true});const r=await s.stream();assert.equal(r.ok,true);const body=await r.response.text();assert.match(body,/ANSWER_CONTEXT_CHANGED/);assert.doesNotMatch(body,/오전 10시부터 시작합니다/);assert.equal(s.saved.length,0);
});
test('customer four roles reuse exact scoped read before reserve, send and release',async()=>{
 for(const role of ['public','staff','admin','owner']){const h=harness({customer:true,role});const r=await h.customer();assert.equal(r.ok,true);assert.match(r.text,label);assert.equal(h.requests.length,1);assert.equal(h.finishes.length,1);assert.equal(h.saved.length,0);assert.deepEqual(h.counts(),{reservations:1,completeReads:3,candidateReads:3});assert.ok(h.events.indexOf('hydrate')<h.events.indexOf('reserve'));}
});
test('customer candidate change before send, after provider or coverage switch denies output',async()=>{
 for(const opts of [{changeBeforeSend:true},{changed:true},{switchToComplete:true}]){const h=harness({customer:true,...opts});const r=await h.customer();assert.equal(r.ok,false);assert.equal(h.finishes.length,1);assert.equal(h.requests.length,opts.changed?1:0);assert.equal(h.counts().reservations,1);}
});
test('unsupported search, hydration mismatch, ACL denial or normal read failure do not reserve',async()=>{
 for(const opts of [{unsupported:true},{missingHydration:true},{denyCandidateAcl:true},{completeError:true}]){const h=harness(opts);assert.equal((await h.admin()).ok,false);assert.equal(h.counts().reservations,0);const c=harness({customer:true,...opts});assert.equal((await c.customer()).ok,false);assert.equal(c.counts().reservations,0);}
});
test('customer denied config, changed role and fabricated citation remain blocked',async()=>{
 const a=harness({customer:true,notReady:true});assert.equal((await a.customer()).ok,false);assert.equal(a.counts().reservations,0);
 const b=harness({customer:true,revokeAt:4});assert.equal((await b.customer()).ok,false);assert.equal(b.requests.length,0);assert.equal(b.finishes.length,1);
 const bad=JSON.parse(raw);bad.citations[0].entry_id=uuid(1);const c=harness({customer:true,raw:JSON.stringify(bad)});assert.equal((await c.customer()).code,'ANSWER_EVIDENCE_INVALID');assert.equal(c.finishes.length,1);
});

test('last root release rechecks candidates after saving; no automatic deletion or retry',async()=>{
 const h=harness({changeAtFinal:true});const r=await h.admin();assert.equal(r.code,'ANSWER_CONTEXT_CHANGED');assert.equal(h.saved.length,1);assert.equal(h.requests.length,1);assert.equal(h.finishes.length,1);
});
test('unchanged source with changed rank is not the same authorized answer envelope',async()=>{
 const a=harness({rankChanged:true});assert.equal((await a.admin()).code,'ANSWER_CONTEXT_CHANGED');assert.equal(a.saved.length,0);const c=harness({customer:true,rankChanged:true});assert.equal((await c.customer()).code,'ANSWER_CONTEXT_CHANGED');assert.equal(c.requests.length,0);assert.equal(c.finishes.length,1);
});
