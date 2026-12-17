import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const nativeRequire=createRequire(import.meta.url);
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const id='hollobiz',actor=uuid(900),categoryId=uuid(901),message='평일 진료시간 10시로 변경',oldText='평일 진료시간 09시';
const catalog={categories:[{id:categoryId,parent_id:null,key:'clinic',name:'진료',revision_no:2}],attributes:[]};
const oldCatalog={categories:[],attributes:[]};
const entry=i=>({entryId:uuid(i),revisionNo:2,title:'정보 '+i,content:'승인 정보 '+i});
const sourceFor=(n,content=oldText)=>Array.from({length:n},(_,i)=>i===n-1?{...entry(i+1),content}:entry(i+1));
const row=e=>({entry_id:e.entryId,revision_no:e.revisionNo,title:e.title,content:e.content});
const context={subject:'진료시간',condition:'평일',value:'10시',unit:'시'};
const rawPlan=(target,input=message,kind='update')=>({intent:'learning',proposals:[{category_id:categoryId,new_category_name:null,evidence:input,attributes:[],facts:[{evidence:input,suggested_minimum_role:'owner',uncertain:kind==='uncertain',comparison:{kind,target_entry_ids:kind==='new'?[]:[target]},context:input===message?context:{subject:null,condition:null,value:null,unit:null}}]}]});
function loadWith(stubs={},postgres=()=>{throw Error('DB_FORBIDDEN');},mockFetch=()=>{throw Error('NETWORK_FORBIDDEN');}){
 const modules=new Map();
 function load(name){if(Object.hasOwn(stubs,name))return stubs[name];if(modules.has(name))return modules.get(name).exports;
  const source=fs.readFileSync(new URL('../../app/_lib/'+name+'.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2017,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mockModule={exports:{}};modules.set(name,mockModule);
  new Function('require','module','exports','fetch',compiled.outputText)(dep=>dep==='server-only'?{}:dep==='postgres'?{__esModule:true,default:postgres}:dep.startsWith('@/app/_lib/')?load(dep.slice('@/app/_lib/'.length)):dep.startsWith('node:')?nativeRequire(dep):(()=>{throw Error('IMPORT_FORBIDDEN');})(),mockModule,mockModule.exports,mockFetch);
  return mockModule.exports;
 }return load;
}
function harness(options={}){
 const input=options.input??message,n=options.count??199;let entries=sourceFor(n,options.duplicate?input:oldText);
 if(options.largeBytes)entries=entries.map((e,i)=>i===n-1?e:{...e,content:'가'.repeat(500)});
 const target=entries[n-1],events=[],requests=[],finishes=[],writes=[],pages=[];let held=false,admissions=0,reservations=0,stage='answer',pagedFinished=false,readerChanged=false,sequence=0;
 const shared={id,project:'fixture-project',host:'fixture-host',ca:'fixture-ca'},reader={...shared,password:'reader'},writer={...shared,password:'writer'},config={apiKey:'fixture-key',model:'fixture-model'},controller=new AbortController();
 const readSearch=(snapshot,paged)=>({status:'ok',coverage:'candidate_only',candidateCount:1,truncated:false,queryTokenCount:1,candidates:[{entryId:target.entryId,categoryId,revisionNo:paged&&options.badSearch?99:snapshot.find(e=>e.entryId===target.entryId).revisionNo,matchedTokens:1,titleTokens:1}]});
 const postgres=opts=>{
  const writing=opts.username===id+'_conv_write.'+shared.project;assert.equal(opts.username,id+(writing?'_conv_write.':'_knowledge_read.')+shared.project);assert.equal(opts.ssl.rejectUnauthorized,true);
  const session=++sequence;let open=false,paged=false,consistent=false,txEntries=[];
  const sql=async(parts,...args)=>{const q=parts.join('?').trim();
   if(q.startsWith('begin ')){assert.ok(!open&&held);open=true;consistent=q==='begin isolation level repeatable read read only';txEntries=structuredClone(entries);if(writing&&q.includes('read committed'))events.push('writer-begin');return [];}
   assert.ok(open&&held);
   if(q==='commit'||q==='rollback'){open=false;if(paged&&q==='commit'){if(options.pagedCommitError){open=true;throw Error('commit failed');}pagedFinished=true;if(options.rotateReader)readerChanged=true;if(options.abortPagedCommit)controller.abort();}if(writing)events.push('writer-'+q);return [];}
   if(q.startsWith('set local '))return [];
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:true}];
   if(q.includes('reader_identity_v1()')||q.includes('conversation_writer_identity_v1()'))return [{client_id:id}];
   if(q.includes('select count(*)=3')){paged=true;assert.equal(stage,'classifier');assert.ok(consistent);events.push('paged-acl');return [{allowed:!options.pagedAclDenied}];}
   if(q.includes('select count(*)=2')||q.startsWith('select exists'))return [{allowed:true}];
   if(q.startsWith('select ai_knowledge.read_learning_catalog_v1(')){assert.deepEqual(args,[id,'owner']);if(paged)events.push('paged-catalog');return [{catalog:paged||n<=49?catalog:oldCatalog}];}
   if(q.includes('from ai_knowledge.read_approved_entries_v1(')){
    assert.ok(consistent);assert.equal(args[0],id);assert.equal(args[1],'owner');assert.equal(args[3],50);
    if(stage==='classifier'&&!paged&&options.classReadError)throw Error('KNOWLEDGE_ROLE_INVALID');
    const cursor=args[2],rows=txEntries.filter(e=>cursor===null||e.entryId>cursor).slice(0,50).map(row);
    if(paged){pages.push({session,cursor});events.push('paged-page');if(options.fakeOverflow)throw Error('PAGED_LEARNING_TOO_LARGE');if(options.badPage&&pages.length===2)return [row(txEntries[49]),...rows.slice(1)];if(options.abortPage&&pages.length===2)controller.abort();}
    return rows;
   }
   if(q.startsWith('select ai_knowledge.search_learning_candidates_v1(')){assert.ok(consistent);assert.equal(args[0],id);assert.equal(args[1],'owner');if(paged)events.push('paged-search');return [{result:readSearch(txEntries,paged)}];}
   if(q.includes('from ai_knowledge.read_answer_candidates_v1(')){assert.ok(consistent);assert.deepEqual(JSON.parse(args[2]),[target.entryId]);return [row(txEntries.find(e=>e.entryId===target.entryId))];}
   if(q.startsWith('select ai_knowledge.record_completed_turn_v1(')){assert.ok(writing);writes.push({kind:'turn',args});return [{code:options.turnCode??'SAVED'}];}
   if(q.startsWith('select ai_knowledge.record_learning_draft_v5(')){
    assert.ok(writing);assert.equal(args.length,9);assert.ok(parts.slice(-3).every(x=>x.startsWith('::text::jsonb')));
    const [plan,approved,meta]=args.slice(-3).map(JSON.parse);writes.push({kind:'draft',plan,approved,meta,args});
    assert.equal(args[0],id);assert.equal(args[1],actor);assert.equal(args[4],uuid(1001));assert.equal(args[5],uuid(1002));
    // Mock DB's independent complete comparison. Real SQL was installed in 2A.
    if(JSON.stringify(approved)!==JSON.stringify(entries)||JSON.stringify(meta)!==JSON.stringify(catalog))return [{code:'STALE_COMPARISON'}];
    return [{code:options.writerCode??'SAVED'}];
   }
   throw Error('UNEXPECTED_FIXTURE_SQL');
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 const lock=async(client,work)=>{assert.equal(client,id);assert.ok(!held);held=true;try{return await work(async parts=>parts.join('').includes('client_runtime_state_v1')?[{status:'active'}]:[{allowed:true}]);}finally{held=false;}};
 const stubs={
  'admin-client-runtime-state':{withRuntimeLock:lock,admitAdminAssistant:async(client,user,mode,signal,before)=>lock(client,async()=>{assert.equal(user,actor);stage=++admissions===2?'classifier':'answer';const denied=await before(config,null);stage='answer';if(options.centralCommitError&&admissions===2)return {ok:false,status:503,code:'SERVICE_UNAVAILABLE'};if(denied)return denied;if(signal.aborted)return {ok:false,status:408,code:'REQUEST_ABORTED'};if(options.denySecond&&admissions===2)return {ok:false,status:402,code:'BUDGET_EXCEEDED'};const i=++reservations;events.push('reserve:'+i);return {ok:true,config,billing:{requestId:uuid(1000+i),finish:async outcome=>{finishes.push({i,outcome});events.push('finish:'+i);return true;}}};})},
  'client-budget-input':{isBudgetClient:x=>x===id},'new-client-runtime':{resolveNewClientRuntime:()=>null},'new-client-binding':{runtimeFingerprint:()=>null},'client-infrastructure':{getClientOpenAIConfig:()=>config},
  'openai-pricing':{ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS:1024,estimateOpenAIResponseCost:()=>({status:'estimated'})},
 };
 const result=text=>({status:'completed',model:config.model,service_tier:'default',usage:{input_tokens:20,output_tokens:5,total_tokens:25},output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]});
 const mockFetch=async(url,init)=>{assert.equal(url,'https://api.openai.com/v1/responses');assert.ok(!held);const body=JSON.parse(init.body);requests.push(body);assert.equal(body.max_output_tokens,1024);assert.equal(body.store,false);assert.ok(!('tools' in body));
  if(body.text.format.name==='learning_structure_comparison'){
   const data=JSON.parse(body.input);assert.equal(data.message,input);assert.deepEqual(data.approved_entries,entries);assert.deepEqual(data.catalog,catalog);assert.equal(data.lexical_search.coverage,'candidate_only');assert.ok(!Object.hasOwn(data,'knowledge_coverage'));
   const plan=rawPlan(options.badTarget?uuid(999):target.entryId,input,options.kind??(options.duplicate?'duplicate':'update'));
   if(options.changeAfterClassifier)entries=entries.map((e,i)=>i===0?{...e,revisionNo:3}:e);
   return Response.json(result(JSON.stringify(plan)));
  }
  assert.equal(body.text.format.name,'approved_answer');const envelope=JSON.parse(body.input);assert.equal(envelope.latest_message,input);assert.deepEqual(envelope.approved_entries,n>49?[target]:entries);
  const answer=JSON.stringify({mode:'grounded',answer:'확인했습니다.',citations:[{entry_id:target.entryId,revision_no:target.revisionNo,quote:target.content}]});
  if(body.stream)return new Response([{type:'response.output_text.delta',delta:answer},{type:'response.completed',response:result(answer)}].map(x=>'data: '+JSON.stringify(x)+'\n\n').join(''),{headers:{'content-type':'text/event-stream'}});
  return Response.json(result(answer));
 };
 const load=loadWith(stubs,postgres,mockFetch),readerModule=load('client-knowledge-reader');
 readerModule.resolveKnowledgeReader=client=>client===id?{...reader,...(readerChanged?{password:'rotated'}:{})}:null;
 readerModule.resolveTenantKnowledgeCredential=(client,kind)=>client===id&&kind==='CONVERSATION'?writer:null;
 const api=load('admin-assistant-openai'),request={token:undefined,verifyRoot:async()=>!(options.revokeAfterPaged&&pagedFinished)},preferences={clientId:id,minimumRole:'public'};
 return {load,events,requests,finishes,writes,pages,controller,get reservations(){return reservations;},json:()=>api.generateAdminAssistantReply(preferences,input,controller.signal,actor,request),stream:()=>api.streamAdminAssistantReply(preferences,[{role:'user',text:input}],controller.signal,actor,request)};
}
function draft(h){const d=h.writes.find(w=>w.kind==='draft');assert.ok(d);return d;}
function persisted(h,result){assert.equal(result.ok,true);assert.equal(result.persistence.status,'saved');assert.equal(h.requests.length,2);assert.equal(h.reservations,2);assert.deepEqual(h.finishes.map(x=>x.i),[1,2]);assert.equal(h.writes.filter(w=>w.kind==='turn').length,1);assert.equal(h.writes.filter(w=>w.kind==='draft').length,1);assert.ok(h.events.includes('writer-commit'));return draft(h);}
test('199 complete entries reach actual root JSON classifier and v5 writer, not the answer subset',async()=>{const h=harness(),d=persisted(h,await h.json());assert.equal(d.approved.length,199);assert.deepEqual(d.plan.proposals[0].facts[0].comparison.targets,[{entryId:uuid(199),baseRevisionNo:2}]);assert.equal(d.plan.proposals[0].base_revision_no,2);assert.equal(new Set(h.pages.map(x=>x.session)).size,1);assert.deepEqual(h.pages.map(x=>x.cursor),[null,uuid(50),uuid(100),uuid(150)]);assert.ok(h.events.indexOf('finish:1')<h.events.indexOf('paged-acl'));assert.ok(h.events.indexOf('paged-search')<h.events.indexOf('reserve:2'));assert.ok(h.events.indexOf('finish:2')<h.events.indexOf('writer-begin'));});
test('60-entry SSE duplicate beyond the first page is persisted with exact and normalized hints',async()=>{const h=harness({count:60,input:oldText,duplicate:true}),r=await h.stream();assert.equal(r.ok,true);const text=await r.response.text();assert.match(text,/"status":"saved"/);assert.match(text,/검색 후보 기반/);const d=draft(h),c=d.plan.proposals[0].facts[0].comparison;assert.equal(c.kind,'duplicate');assert.deepEqual(c.exactDuplicateIds,[uuid(60)]);assert.deepEqual(c.normalizedDuplicateIds,[uuid(60)]);assert.equal(d.approved.length,60);assert.equal(h.requests.length,2);});
test('49 retains old input; 50 is the first expanded input',async()=>{for(const n of [49,50]){const h=harness({count:n}),d=persisted(h,await h.json());assert.equal(d.approved.length,n);assert.equal(h.pages.length,n===49?0:2);}});
test('200th entry and global UTF-8 overflow skip second reserve and save review marker only',async()=>{for(const o of [{count:200},{count:60,largeBytes:true}]){const h=harness(o),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.intent,'review_overflow');assert.equal(r.persistence.status,'review_required');assert.equal(h.requests.length,1);assert.equal(h.reservations,1);assert.equal(h.finishes.length,1);assert.equal(h.writes.filter(w=>w.kind==='draft').length,0);const turn=h.writes.find(w=>w.kind==='turn');assert.equal(turn.args[5],message);assert.equal(turn.args[7],'review_overflow');assert.equal(turn.args[8],uuid(1001));assert.ok(h.events.includes('writer-commit'));}});
test('malformed cursor, paged ACL denial and stale lexical hint never reserve classifier',async()=>{for(const o of [{badPage:true},{pagedAclDenied:true},{badSearch:true}]){const h=harness(o),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.intent,'unclassified');assert.equal(h.requests.length,1);assert.equal(h.reservations,1);assert.equal(h.writes.filter(w=>w.kind==='draft').length,0);}});
test('ordinary read failure never selects paging',async()=>{const h=harness({classReadError:true}),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.intent,'unclassified');assert.equal(h.pages.length,0);assert.equal(h.requests.length,1);});
test('revoked root, cancellation and reader rotation deny second reserve and draft',async()=>{for(const o of [{revokeAfterPaged:true},{abortPage:true},{rotateReader:true}]){const h=harness(o);await h.json();assert.equal(h.reservations,1);assert.equal(h.requests.length,1);assert.equal(h.writes.filter(w=>w.kind==='draft').length,0);}});
test('budget denial after complete paging makes no second provider request',async()=>{const h=harness({denySecond:true}),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.intent,'unclassified');assert.equal(h.pages.length,4);assert.equal(h.requests.length,1);assert.equal(h.reservations,1);});
test('foreign target and false novelty with later literal duplicate settle but produce no draft',async()=>{for(const o of [{badTarget:true},{duplicate:true,input:oldText,kind:'new'}]){const h=harness(o),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.intent,'unclassified');assert.equal(h.requests.length,2);assert.equal(h.finishes.length,2);assert.equal(h.writes.filter(w=>w.kind==='draft').length,0);}});
test('non-candidate revision change after classification rejects stale full writer input, rolls back turn',async()=>{const h=harness({changeAfterClassifier:true}),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.status,'not_saved');assert.equal(draft(h).approved[0].revisionNo,2);assert.ok(h.events.includes('writer-rollback'));assert.equal(h.requests.length,2);assert.equal(h.writes.filter(w=>w.kind==='draft').length,1);});
test('v5 review and replay results preserve existing distinct delivery behavior',async()=>{for(const writerCode of ['REVIEW_REQUIRED','ALREADY_SAVED']){const h=harness({writerCode,kind:'uncertain'}),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.status,writerCode==='REVIEW_REQUIRED'?'review_required':'saved');assert.equal(draft(h).approved.length,199);assert.equal(h.requests.length,2);}});
const pure=loadWith(),paged=pure('paged-learning-comparison'),comp=pure('learning-comparison'),plan=pure('learning-comparison-plan');
const collect=entries=>paged.collectPagedLearningSnapshot(async(after,limit)=>entries.filter(e=>after===null||e.entryId>after).slice(0,limit),new AbortController().signal);
test('legacy 49-entry and candidate-only contracts cannot opt into expanded plan',async()=>{const es=sourceFor(60),s=await collect(es),v={kind:'update',target_entry_ids:[uuid(60)]};assert.throws(()=>comp.makeComparisonSnapshot(es));assert.equal(comp.parseLearningComparison(v,message,s),null);assert.equal(comp.parsePagedLearningComparison(v,message,{coverage:'candidate_only',approvedEntries:es,snapshotFingerprint:s.snapshotFingerprint}),null);assert.equal(plan.parseComparedLearningPlan(JSON.stringify(rawPlan(uuid(60))),catalog,message,{entries:es}),null);});
test('paged digest and exact coverage/row shape validated before plan acceptance',async()=>{const s=await collect(sourceFor(199)),v={kind:'update',target_entry_ids:[uuid(199)]};for(const bad of [{...s,snapshotFingerprint:'a'.repeat(64)},{...s,entries:[]},{...s,approvedEntries:s.approvedEntries.slice(0,-1)},{...s,approvedEntries:s.approvedEntries.map((e,i)=>i===0?{...e,title:'changed'}:e)}])assert.equal(comp.parsePagedLearningComparison(v,message,bad),null);});
test('all 199 exact duplicate IDs preserved, and comparison-v1 digest remains backward compatible',async()=>{const es=sourceFor(199).map(e=>({...e,content:oldText})),s=await collect(es),v={kind:'duplicate',target_entry_ids:[uuid(199)]};const c=comp.parsePagedLearningComparison(v,oldText,s);assert.ok(c);assert.equal(c.exactDuplicateIds.length,199);assert.equal(c.normalizedDuplicateIds.length,199);assert.equal(c.exactDuplicateIds[198],uuid(199));const small=es.slice(0,49),a=await collect(small),m={kind:'duplicate',target_entry_ids:[uuid(49)]};assert.deepEqual(comp.parsePagedLearningComparison(m,oldText,a),comp.parseLearningComparison(m,oldText,{entries:small}));});
test('writer expanded plan gate independently rejects modified hints, target revision and full snapshot',async()=>{const es=sourceFor(199),s=await collect(es),p=plan.parseComparedLearningPlan(JSON.stringify(rawPlan(uuid(199))),catalog,message,s);assert.ok(p);assert.equal(plan.comparedPlanCurrent(p,s),true);for(const edit of [x=>x.comparison.targets[0].baseRevisionNo++,x=>x.comparison.exactDuplicateIds.push(uuid(1)),x=>x.comparison.normalizedDuplicateIds.push(uuid(1)),x=>x.context.condition='토요일',x=>x.comparison.snapshotFingerprint='a'.repeat(64)]){const forged=structuredClone(p);edit(forged.proposals[0].facts[0]);assert.equal(plan.comparedPlanCurrent(forged,s),false);}const newer=await collect(es.map((e,i)=>i===0?{...e,revisionNo:3}:e));assert.equal(plan.comparedPlanCurrent(p,newer),false);});

test('overflow SSE releases a committed marker and continuation, never a second request or draft',async()=>{const h=harness({count:200}),r=await h.stream();assert.equal(r.ok,true);const text=await r.response.text();assert.match(text,/"status":"review_required"/);assert.match(text,/"intent":"review_overflow"/);assert.match(text,/"conversationToken":"[a-f0-9-]+\.[a-f0-9]{64}"/);assert.equal(h.requests.length,1);assert.equal(h.reservations,1);assert.equal(h.writes.filter(w=>w.kind==='draft').length,0);assert.equal(h.writes[0].args[7],'review_overflow');});
test('ordinary database errors, matching error strings and uncertain commits never become overflow markers',async()=>{for(const o of [{fakeOverflow:true},{pagedCommitError:true},{centralCommitError:true},{pagedAclDenied:true},{badPage:true}]){const h=harness({count:200,...o}),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.intent,'unclassified');assert.equal(r.persistence.status,'saved');assert.equal(h.reservations,1);assert.equal(h.writes[0].args[7],'unclassified');assert.equal(h.writes.filter(w=>w.kind==='draft').length,0);}});
test('overflow rechecks root, reader rotation and cancellation before any marker save',async()=>{for(const o of [{revokeAfterPaged:true},{rotateReader:true},{abortPagedCommit:true}]){const h=harness({count:200,...o});await h.json();assert.equal(h.reservations,1);assert.ok(h.writes.every(w=>w.kind==='turn'&&w.args[7]!=='review_overflow'));}});
test('overflow marker write rejection never reports review saved or retries',async()=>{const h=harness({count:200,turnCode:'BILLING_NOT_SETTLED'}),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.status,'not_saved');assert.equal(h.writes.length,1);assert.ok(h.events.includes('writer-rollback'));assert.equal(h.reservations,1);assert.equal(h.requests.length,1);});
test('overflow marker replay preserves committed review status without draft',async()=>{const h=harness({count:200,turnCode:'ALREADY_SAVED'}),r=await h.json();assert.equal(r.ok,true);assert.equal(r.persistence.status,'review_required');assert.equal(r.persistence.intent,'review_overflow');assert.equal(h.writes.length,1);assert.equal(h.requests.length,1);});
test('review_overflow is not a provider intent or learning plan',()=>{const i=pure('conversation-intent');assert.ok(!i.CONVERSATION_INTENTS.includes('review_overflow'));assert.equal(i.parseConversationIntent({intent:'review_overflow'}),null);assert.equal(i.parseConversationIntentText('{"intent":"review_overflow"}'),null);});

test('admin hook distinguishes saved overflow, ordinary review and failed save; continuation preserved',()=>{const src=fs.readFileSync(new URL('../../app/_hooks/use-admin-assistant-chat.ts',import.meta.url),'utf8'),compiled=ts.transpileModule(src,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2017},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);let handlers;const notices=[],mockModule={exports:{}};const fake={"@/app/_shadcn/components/ui/toast":{toast:{add:x=>notices.push(x)}},"@ai-sdk/react":{useChat:x=>{handlers=x;return {}}},ai:{DefaultChatTransport:class {constructor(x){this.options=x;}}},react:{useState:f=>[f()],useMemo:f=>f()}};new Function('require','module','exports',compiled.outputText)(dep=>{assert.ok(Object.hasOwn(fake,dep));return fake[dep];},mockModule,mockModule.exports);mockModule.exports.useAdminAssistantChat();for(const persistence of [{status:'review_required',intent:'review_overflow',conversationToken:'token'},{status:'review_required',intent:'learning'},{status:'not_saved',intent:'review_overflow'}])handlers.onFinish({message:{metadata:{persistence}}});assert.equal(notices.length,3);assert.match(notices[0].title,/한도를 초과/);assert.match(notices[0].description,/학습 분류 및 승인된 정보 변경은 하지 않았습니다/);assert.match(notices[1].title,/관리자 검토/);assert.equal(notices[2].type,'error');const r=handlers.transport.options.prepareSendMessagesRequest({body:{clientId:id,minimumRole:'owner'},messages:[{role:'assistant',parts:[{type:'text',text:'answer'}],metadata:{clientId:id,persistence:{status:'review_required',intent:'review_overflow',conversationToken:'token'}}},{role:'user',parts:[{type:'text',text:message}]}]});assert.equal(r.body.conversationToken,'token');assert.ok(!Object.hasOwn(r.body,'intent'));});
