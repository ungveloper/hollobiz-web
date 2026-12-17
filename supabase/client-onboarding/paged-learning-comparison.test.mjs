import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const req=createRequire(import.meta.url);
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const config={id:'hollobiz',project:'fixture-project',host:'fixture-host',ca:'fixture-ca',password:'fixture-secret'};
const query='평일 진료시간';
const entry=i=>({entryId:uuid(i),revisionNo:1,title:'정보 '+i,content:'승인된 내용 '+i});
const entries=n=>Array.from({length:n},(_,i)=>entry(i+1));
const dbRow=e=>({entry_id:e.entryId,revision_no:e.revisionNo,title:e.title,content:e.content});
const emptySearch={status:'ok',coverage:'candidate_only',candidateCount:0,truncated:false,queryTokenCount:1,candidates:[]};
const category={id:uuid(900),parent_id:null,key:'clinic',name:'진료',revision_no:1};
const catalog={categories:[category],attributes:[]};
const searchFor=e=>({...emptySearch,candidateCount:1,candidates:[{entryId:e.entryId,categoryId:category.id,revisionNo:e.revisionNo,matchedTokens:1,titleTokens:1}]});
function harness(options={}){
 const source=options.entries??entries(0),events=[],pages=[],modules=new Map(),controller=new AbortController();let opened=0;
 const postgres=opts=>{opened++;assert.equal(opts.username,config.id+'_knowledge_read.'+config.project);assert.equal(opts.ssl.rejectUnauthorized,true);
  const sql=async(parts,...args)=>{const q=parts.join('?');
   if(q.startsWith('begin ')||q.startsWith('set local ')||q==='rollback'||q==='commit'){events.push(q);if(q==='commit'){if(options.commitError)throw Error('commit failed');if(options.abortCommit)controller.abort();}return [];}
   if(q.includes('current_user=? and session_user=current_user'))return [{allowed:!options.roleError}];
   if(q.includes('reader_identity_v1()'))return [{client_id:options.identityError?'foreign':config.id}];
   if(q.includes('select count(*)=3')){events.push('acl');assert.match(q,/row_security=on/);assert.match(q,/read_learning_catalog_v1/);assert.match(q,/read_approved_entries_v1/);assert.match(q,/search_learning_candidates_v1/);assert.match(q,/aclexplode/);return [{allowed:!options.aclError}];}
   if(q.includes('select count(*)=2'))return [{allowed:true}];
   if(q.includes('from ai_knowledge.read_approved_entries_v1(')){
    assert.equal(args[0],config.id);assert.equal(args[1],'owner');assert.equal(args[3],50);assert.match(q,/order by entry_id/);assert.match(q,/octet_length\(content\)<=65536/);
    const cursor=args[2];pages.push(cursor);events.push('page');if(options.pageError===pages.length)throw Error('page failed');
    const rows=source.filter(e=>cursor===null||e.entryId>cursor).slice(0,50).map(dbRow);
    if(options.abortPage===pages.length)controller.abort();
    return options.pageTransform?options.pageTransform(rows,pages.length):rows;
   }
   if(q.includes('select ai_knowledge.read_learning_catalog_v1(')){assert.deepEqual(args,[config.id,'owner']);events.push('catalog');return options.catalogRows??[{catalog}];}
   if(q.includes('select ai_knowledge.search_learning_candidates_v1(')){assert.equal(args[0],config.id);assert.equal(args[1],'owner');assert.equal(args[3],10);events.push('search');if(options.abortSearch)controller.abort();return options.searchRows??[{result:options.search??emptySearch}];}
   throw Error('unexpected SQL '+q);
  };sql.release=async()=>{events.push('release');};return {reserve:async()=>sql,end:async()=>{events.push('end');}};
 };
 function load(name){if(modules.has(name))return modules.get(name).exports;
  const src=fs.readFileSync(new URL('../../app/_lib/'+name+'.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(src,{compilerOptions:{target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mockModule={exports:{}};modules.set(name,mockModule);
  new Function('require','module','exports',compiled.outputText)(dep=>{if(dep==='server-only')return {};if(dep==='postgres')return postgres;if(dep.startsWith('@/app/_lib/'))return load(dep.slice('@/app/_lib/'.length));if(dep.startsWith('node:'))return req(dep);throw Error('unexpected import '+dep);},mockModule,mockModule.exports);return mockModule.exports;
 }
 const reader=load('client-knowledge-reader');return {load,reader,events,pages,controller,opened:()=>opened,run:(input=query)=>reader.readPagedLearningComparisonContext(config,input,controller.signal)};
}
for(const n of [0,49,50,60,100,150,199])test(`complete ${n} entries with final short page and one transaction`,async()=>{
 const data=entries(n),h=harness({entries:data,search:n?searchFor(data[n-1]):emptySearch});const r=await h.run();
 assert.equal(r.snapshot.coverage,'complete_paginated');assert.equal(Object.hasOwn(r.snapshot,'entries'),false);assert.deepEqual(r.snapshot.approvedEntries,data);assert.match(r.snapshot.snapshotFingerprint,/^[a-f0-9]{64}$/);assert.deepEqual(r.catalog,catalog);
 assert.equal(r.search.candidateCount,n?1:0);assert.deepEqual(h.pages,Array.from({length:Math.floor(n/50)+1},(_,i)=>i?uuid(i*50):null));
 assert.deepEqual(h.events,['begin isolation level repeatable read read only',"set local statement_timeout='8s'",'acl',...h.pages.map(()=> 'page'),'catalog','search','commit','release','end']);
});
test('200th entry is a lookahead and rejects 200 or more without catalog/search',async()=>{for(const n of [200,201,1000]){const h=harness({entries:entries(n)});await assert.rejects(h.run(),{message:'PAGED_LEARNING_TOO_LARGE'});assert.equal(h.pages.length,4);assert.ok(!h.events.includes('rollback'));assert.ok(!h.events.includes('catalog'));assert.ok(h.events.includes('commit'));}});
test('duplicate or non-increasing cursor across pages fails closed',async()=>{for(const change of [r=>[dbRow(entry(50)),...r.slice(1)],r=>[...r].reverse()]){const h=harness({entries:entries(60),pageTransform:(r,i)=>i===2?change(r):r});await assert.rejects(h.run());assert.ok(h.events.includes('rollback'));}});
test('malformed page, revision and text cannot be partial success',async()=>{for(const bad of [null,Array(51).fill(dbRow(entry(1))),[{...dbRow(entry(1)),revision_no:2147483648}],[{...dbRow(entry(1)),content:' '}],[{...dbRow(entry(1)),content:'\0'}],[{...dbRow(entry(1)),content:'\ud800'}]]){const h=harness({pageTransform:()=>bad});await assert.rejects(h.run());assert.ok(h.events.includes('rollback'));}});
test('global JSON byte cap includes escaped content and previous pages',async()=>{const data=entries(60).map(e=>({...e,content:'가'.repeat(450)}));const h=harness({entries:data});await assert.rejects(h.run(),{message:'PAGED_LEARNING_TOO_LARGE'});assert.ok(h.events.includes('commit'));assert.ok(!h.events.includes('rollback'));const q=harness({entries:[{...entry(1),content:'"'.repeat(40000)}]});await assert.rejects(q.run(),{message:'PAGED_LEARNING_TOO_LARGE'});});
test('exact 64KiB serialized payload accepted, one extra byte rejected',async()=>{const e={...entry(1),content:'x'},base=Buffer.byteLength(JSON.stringify([e]));e.content='x'.repeat(65536-base+1);assert.equal(Buffer.byteLength(JSON.stringify([e])),65536);assert.equal((await harness({entries:[e]}).run()).snapshot.approvedEntries.length,1);await assert.rejects(harness({entries:[{...e,content:e.content+'x'}]}).run(),{message:'PAGED_LEARNING_TOO_LARGE'});});
test('fingerprint stable and includes content, title, revision and every later entry',async()=>{const data=entries(60),read=async es=>(await harness({entries:es}).run()).snapshot.snapshotFingerprint;const a=await read(data);assert.equal(a,await read(data));for(const changed of [{content:'다른 값'},{title:'다른 제목'},{revisionNo:2}])assert.notEqual(a,await read(data.map((e,i)=>i===59?{...e,...changed}:e)));assert.notEqual(a,await read(data.slice(0,-1)));});
test('lexical hints can refer to later pages but not foreign or stale entries',async()=>{const data=entries(60);for(const e of [entry(61),{...entry(60),revisionNo:2}]){const h=harness({entries:data,search:searchFor(e)});await assert.rejects(h.run());assert.ok(h.events.includes('rollback'));}const h=harness({entries:data,search:{...emptySearch,candidateCount:1,candidates:[]}});await assert.rejects(h.run());});
test('unsupported search stays distinct; long question is not silently cut',async()=>{for(const status of ['unsupported_query','unsupported_documents','overflow']){const h=harness({entries:entries(60),search:{status,coverage:'candidate_only'}});const r=await h.run();assert.equal(r.search.status,status);assert.equal(r.snapshot.approvedEntries.length,60);}const h=harness();const r=await h.run('가'.repeat(501));assert.equal(r.search.status,'not_queried');assert.ok(!h.events.includes('search'));});
test('catalog shape, role, tenant, ACL and errors deny result',async()=>{for(const o of [{catalogRows:[]},{catalogRows:[{catalog:{categories:[{...category,parent_id:uuid(901)}],attributes:[]}}]},{roleError:true},{identityError:true},{aclError:true},{entries:entries(60),pageError:2},{searchRows:[]},{commitError:true}]){const h=harness(o);await assert.rejects(h.run());assert.ok(h.events.includes('rollback'));if(o.roleError||o.identityError||o.aclError)assert.equal(h.pages.length,0);}});
test('invalid input or pre-abort does not open database',async()=>{for(const input of ['', ' ', '\0','\ud800','x'.repeat(4001)]){const h=harness();await assert.rejects(h.run(input));assert.equal(h.opened(),0);}const h=harness();h.controller.abort();await assert.rejects(h.run(),{message:'REQUEST_ABORTED'});assert.equal(h.opened(),0);});
test('abort during pages, search or commit never returns snapshot',async()=>{for(const o of [{abortPage:1,entries:entries(60)},{abortSearch:true},{abortCommit:true}]){const h=harness(o);await assert.rejects(h.run(),{message:'REQUEST_ABORTED'});if(o.abortPage)assert.equal(h.pages.length,1);if(!o.abortCommit)assert.ok(h.events.includes('rollback'));}});
test('old complete and candidate contracts still reject expanded input',async()=>{const data=entries(60),h=harness({entries:data});const r=await h.run();assert.throws(()=>h.load('learning-comparison').makeComparisonSnapshot(r.snapshot.approvedEntries),{message:'LEARNING_COMPARISON_TOO_LARGE'});assert.equal(h.load('learning-comparison').parseLearningComparison({kind:'new',target_entry_ids:[]},'새로운 정보',r.snapshot),null);assert.throws(()=>h.load('answer-candidate-context').makeAnswerCandidateContext(emptySearch,r.snapshot.approvedEntries));const old=harness({entries:data});await assert.rejects(old.reader.readLearningComparisonContext(config,query),{message:'LEARNING_COMPARISON_TOO_LARGE'});assert.equal(old.pages.length,1);});
test('literal and NFC whitespace matches include entries beyond the first page',async()=>{const data=entries(60);data[54].content='평일 오전 9시';data[55].content='평일  오전 9시';data[56].content='평일 오전 10시';data[57].content='평일 오전 9시.';const h=harness({entries:data});const r=await h.run();const match=h.load('paged-learning-comparison').findPagedLearningEvidenceMatches(r.snapshot,'평일 오전 9시');assert.deepEqual(match.exactDuplicateIds,[uuid(55)]);assert.deepEqual(match.normalizedDuplicateIds,[uuid(55),uuid(56)]);assert.equal(match.coverage,'complete_paginated');assert.equal(match.snapshotFingerprint,r.snapshot.snapshotFingerprint);assert.equal(Object.hasOwn(match,'kind'),false);});
test('no match does not classify new; no case folding or unit conversion',async()=>{const h=harness({entries:[{...entry(1),content:'A 1 kg'}]});const {snapshot}=await h.run();for(const evidence of ['a 1 kg','A 1000 g','A 1 kg.','different']){const match=h.load('paged-learning-comparison').findPagedLearningEvidenceMatches(snapshot,evidence);assert.deepEqual(match.exactDuplicateIds,[]);assert.deepEqual(match.normalizedDuplicateIds,[]);assert.equal(Object.hasOwn(match,'kind'),false);}});
test('review hints reject forged or modified shape, digest, evidence and candidate subset',async()=>{const h=harness({entries:entries(60)});const {snapshot}=await h.run();const match=h.load('paged-learning-comparison').findPagedLearningEvidenceMatches;for(const bad of [{...snapshot,coverage:'candidate_only'},{...snapshot,approvedEntries:snapshot.approvedEntries.slice(0,10)},{...snapshot,snapshotFingerprint:'a'.repeat(64)},{...snapshot,extra:true},{...snapshot,approvedEntries:snapshot.approvedEntries.map((e,i)=>i===59?{...e,revisionNo:2}:e)}])assert.throws(()=>match(bad,'확인'));for(const evidence of ['', '\0','\ud800','가'.repeat(501)])assert.throws(()=>match(snapshot,evidence));});

test('only a committed local collector bound is a typed overflow; commit failure or abort never is',async()=>{for(const o of [{},{commitError:true},{abortCommit:true}]){const h=harness({entries:entries(200),...o}),Overflow=h.load('paged-learning-comparison').PagedLearningOverflow;await assert.rejects(h.run(),e=>o.commitError?e.message==='commit failed'&&!(e instanceof Overflow):o.abortCommit?e.message==='REQUEST_ABORTED'&&!(e instanceof Overflow):e instanceof Overflow);assert.ok(h.events.includes('commit'));if(o.commitError)assert.ok(h.events.includes('rollback'));}});
