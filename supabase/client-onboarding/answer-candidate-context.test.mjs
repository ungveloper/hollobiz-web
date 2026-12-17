import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import ts from 'typescript';
const req=createRequire(import.meta.url);
const uuid=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0');
const config={id:'hollobiz',project:'project',host:'host',ca:'ca',password:'mock-secret'};
const query='진료시간 09:00';
const entries=[{entryId:uuid(81),revisionNo:2,title:'진료시간',content:'평일 오전 9시'}, {entryId:uuid(92),revisionNo:3,title:'진료시간',content:'토요일 오전 10시'}];
const rows=entries.map(e=>({entry_id:e.entryId,revision_no:e.revisionNo,title:e.title,content:e.content}));
const ok={status:'ok',coverage:'candidate_only',candidateCount:2,truncated:false,queryTokenCount:2,candidates:entries.map((e,i)=>({entryId:e.entryId,categoryId:uuid(1),revisionNo:e.revisionNo,matchedTokens:2-i,titleTokens:1}))};
function harness(options={}){
 const events=[],calls=[],modules=new Map();let opened=0;
 const postgres=opts=>{opened++;assert.equal(opts.username,config.id+'_knowledge_read.'+config.project);assert.equal(opts.ssl.rejectUnauthorized,true);
  const sql=async(parts,...values)=>{const s=parts.join('?');calls.push({s,values});
   if(s.startsWith('begin ')||s.startsWith('set local ')||s==='commit'||s==='rollback'){events.push(s);if(options.commitError&&s==='commit')throw Error('commit failed');return [];}
   if(s.includes('current_user=? and session_user=current_user'))return [{allowed:!options.roleError}];
   if(s.includes('reader_identity_v1()'))return [{client_id:options.otherTenant?'foreign':config.id}];
   if(s.includes('select count(*)=2'))return [{allowed:!options.aclError}];
   if(s.includes('select ai_knowledge.search_learning_candidates_v1(')){events.push('search');return options.searchError?[]:[{result:options.search??ok}];}
   if(s.includes('from ai_knowledge.read_answer_candidates_v1(')){events.push('hydrate');assert.match(s,/::text::jsonb/);return options.rows??rows;}
   throw Error('unexpected SQL '+s);
  };sql.release=async()=>{};return {reserve:async()=>sql,end:async()=>{}};
 };
 function load(name){if(modules.has(name))return modules.get(name).exports;
  const source=fs.readFileSync(new URL('../../app/_lib/'+name+'.ts',import.meta.url),'utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});assert.equal(compiled.diagnostics.length,0);
  const mockModule={exports:{}};modules.set(name,mockModule);
  new Function('require','module','exports',compiled.outputText)(dep=>{
   if(dep==='server-only')return {};
   if(dep==='postgres')return postgres;
   if(dep.startsWith('@/app/_lib/'))return load(dep.slice('@/app/_lib/'.length));
   if(dep.startsWith('node:'))return req(dep);
   throw Error('unexpected import '+dep);
  },mockModule,mockModule.exports);return mockModule.exports;
 }
 const reader=load('client-knowledge-reader');return {reader,make:load('answer-candidate-context').makeAnswerCandidateContext,calls,events,opened:()=>opened,run:(role='public',input=query)=>reader.readAnswerCandidateContext(config,role,input)};
}
for(const role of ['public','staff','admin','owner'])test(`candidate search and hydration use same ${role} role and transaction`,async()=>{
 const h=harness();const result=await h.run(role);assert.deepEqual(result,{coverage:'candidate_only',search:ok,entries});assert.equal(Object.hasOwn(result,'snapshot'),false);
 const calls=h.calls.filter(x=>/select ai_knowledge.search_learning_candidates_v1\(|from ai_knowledge.read_answer_candidates_v1\(/.test(x.s));assert.equal(calls.length,2);assert.deepEqual(calls.map(x=>x.values.slice(0,2)),[[config.id,role],[config.id,role]]);assert.deepEqual(JSON.parse(calls[1].values[2]),entries.map(e=>e.entryId));
 assert.equal(h.calls.some(x=>x.s.includes('from ai_knowledge.read_approved_entries_v1(')),false);assert.deepEqual(h.events,['begin isolation level repeatable read read only',"set local statement_timeout='8s'",'search','hydrate','commit']);
});
test('truncated search keeps total and rank, without pretending subset is complete',async()=>{
 const es=Array.from({length:10},(_,i)=>({entryId:uuid(81+i),revisionNo:1,title:'검증',content:'정보'}));const s={...ok,candidateCount:70,truncated:true,candidates:es.map(e=>({entryId:e.entryId,categoryId:uuid(1),revisionNo:1,matchedTokens:1,titleTokens:0}))};const h=harness();assert.deepEqual(h.make(s,es),{coverage:'candidate_only',search:s,entries:es});
});
test('no lexical hits still candidate-only, verifies empty RPC result',async()=>{const h=harness({search:{...ok,candidateCount:0,candidates:[]},rows:[]});const r=await h.run();assert.equal(r.search.status,'ok');assert.equal(r.coverage,'candidate_only');assert.deepEqual(r.entries,[]);assert.ok(h.events.includes('hydrate'));});
test('unsupported and overflow are distinct and never hydrate',async()=>{for(const status of ['unsupported_query','unsupported_documents','overflow']){const h=harness({search:{status,coverage:'candidate_only'}});assert.deepEqual(await h.run(),{coverage:'candidate_only',search:{status,coverage:'candidate_only'},entries:[]});assert.equal(h.events.includes('hydrate'),false);}});
test('long or unsupported Unicode query never searches or hydrates',async()=>{for(const input of ['가'.repeat(501),'\0','\ud800',' ']){const h=harness();const r=await h.run('public',input);assert.equal(r.search.status,'not_queried');assert.equal(h.events.includes('search'),false);assert.equal(h.events.includes('hydrate'),false);}});
test('missing, foreign, wrong revision, duplicate or unsorted hydration rolls back',async()=>{for(const bad of [rows.slice(0,1),[rows[0],{...rows[1],entry_id:uuid(93)}],[{...rows[0],revision_no:1},rows[1]],[rows[0],rows[0]],rows.slice().reverse()]){const h=harness({rows:bad});await assert.rejects(h.run());assert.ok(h.events.includes('rollback'));assert.equal(h.events.includes('commit'),false);}});
test('payload byte bound and malformed content fail closed',async()=>{for(const bad of [[{...rows[0],content:'가'.repeat(22000)},rows[1]],[{...rows[0],content:'x'.repeat(40000)},{...rows[1],content:'x'.repeat(40000)}],[{...rows[0],content:''},rows[1]]])await assert.rejects(harness({rows:bad}).run());});
test('bad role, identity or ACL prevents any search or hydration',async()=>{const h=harness();await assert.rejects(h.run('root'));assert.equal(h.opened(),0);for(const options of [{roleError:true},{otherTenant:true},{aclError:true}]){const h=harness(options);await assert.rejects(h.run());assert.equal(h.events.includes('search'),false);}});
test('malformed search and uncertain commit never return candidates',async()=>{for(const options of [{searchError:true},{search:{...ok,candidateCount:3}},{commitError:true}]){const h=harness(options);await assert.rejects(h.run());assert.ok(h.events.includes('rollback'));}});
test('non-success status cannot carry entries; empty success cannot carry extraneous IDs',()=>{const h=harness();assert.throws(()=>h.make({status:'overflow',coverage:'candidate_only'},entries));assert.throws(()=>h.make({...ok,candidateCount:0,candidates:[]},entries));assert.throws(()=>h.make({...ok,coverage:'complete'},entries));});
