import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {runInThisContext} from 'node:vm';
import ts from 'typescript';

// Execute the real writer module with a mock SQL transport. No credentials, DB or provider.
const source=fs.readFileSync(new URL('../../app/_lib/client-conversation-writer.ts',import.meta.url),'utf8');
const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});
assert.equal(compiled.diagnostics.length,0);
const factory=runInThisContext('(function(require,module,exports){\n'+compiled.outputText+'\n})');
const uuid=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const config={id:'sample_client',project:'mock',host:'mock.invalid',ca:'mock',password:'mock'};
const turn={conversationId:uuid(1),userId:uuid(2),assistantId:uuid(3),token:'mock'};
const draft={billingId:uuid(5),plan:{intent:'learning',proposals:[{evidence:'진료시간 09:00'}]},snapshot:{entries:[{entryId:uuid(6),revisionNo:1,title:'진료시간',content:'09:00'}]},catalog:{categories:[],attributes:[]}};
function fixture(stagedCode='SAVED'){
 const calls=[];
 const sql=async(strings,...values)=>{
  const query=strings.join('?');calls.push(query);
  if(query.includes('record_learning_draft_v5(')&&query.startsWith('select ai_knowledge.')){
   assert.equal(values.length,9);
   // PostgreSQL type inference must treat the string parameters as TEXT before JSONB parsing.
   assert.equal(strings.slice(-3).every(s=>s.startsWith('::text::jsonb')),true);
   assert.deepEqual(values.slice(-3).map(v=>JSON.parse(v)),[draft.plan,draft.snapshot.entries,draft.catalog]);
   return [{code:stagedCode}];
  }
  if(query.startsWith('select ai_knowledge.record_completed_turn_v1'))return [{code:'SAVED'}];
  if(query.includes(' as allowed'))return [{allowed:true}];
  if(query.includes(' as client_id'))return [{client_id:config.id}];
  return [];
 };
 sql.release=async()=>{};
 const postgres=()=>({reserve:async()=>sql,end:async()=>{}});
 const mockModule={exports:{}};
 const require=id=>{
  if(id==='server-only')return {};
  if(id==='postgres')return {__esModule:true,default:postgres};
  if(id==='@/app/_lib/client-knowledge-reader')return {resolveTenantKnowledgeCredential:()=>config,validKnowledgeCursor:v=>typeof v==='string'&&/^[0-9a-f-]{36}$/.test(v)};
  if(id==='@/app/_lib/learning-comparison-plan')return {comparedPlanCurrent:()=>true};
  if(id==='@/app/_lib/review-queue-contract')return {parseReviewQueueRequest:()=>{throw Error('REVIEW_FORBIDDEN');},parseReviewQueueRows:()=>{throw Error('REVIEW_FORBIDDEN');}};
  if(id==='@/app/_lib/work-request-contract')return {WORK_PAGE_SIZE:20,parseWorkListResult:()=>{throw Error('WORK_FORBIDDEN');},parseWorkReadResult:()=>{throw Error('WORK_FORBIDDEN');},parseWorkCreateResult:()=>{throw Error('WORK_FORBIDDEN');},parseWorkStatusResult:()=>{throw Error('WORK_FORBIDDEN');}};
  if(id==='node:crypto'||id==='node:tls')return {};
  throw Error('Unexpected import');
 };
 factory(require,mockModule,mockModule.exports);
 const save=(d=draft)=>mockModule.exports.saveCompletedConversation(config,uuid(4),turn,'진료시간 09:00','확인','learning',uuid(7),d);
 return {calls,save};
}
for(const code of ['SAVED','ALREADY_SAVED'])test('writer preserves JSON shapes and commits '+code,async()=>{const {save,calls}=fixture(code);assert.equal(await save(),true);assert.ok(calls.includes('begin isolation level read committed'));assert.ok(calls.includes('commit'));assert.ok(!calls.includes('rollback'));});
test('writer rolls back rejected draft without retry',async()=>{const {save,calls}=fixture('STALE_COMPARISON');await assert.rejects(save(),/LEARNING_DRAFT_WRITE_FAILED/);assert.ok(calls.includes('rollback'));assert.ok(!calls.includes('commit'));assert.equal(calls.filter(q=>q.startsWith('select ai_knowledge.record_learning_draft_v5')).length,1);});

test('writer commits private conflict review and reports distinct outcome',async()=>{const {save,calls}=fixture('REVIEW_REQUIRED');assert.equal(await save(),'REVIEW_REQUIRED');assert.ok(calls.includes('commit'));assert.ok(!calls.includes('rollback'));assert.equal(calls.filter(q=>q.startsWith('select ai_knowledge.record_learning_draft_v5')).length,1);});
test('writer fails closed on replay conflict without duplicate attempt',async()=>{const {save,calls}=fixture('CONFLICT');await assert.rejects(save(),/LEARNING_DRAFT_WRITE_FAILED/);assert.ok(calls.includes('rollback'));assert.ok(!calls.includes('commit'));assert.equal(calls.filter(q=>q.startsWith('select ai_knowledge.record_learning_draft_v5')).length,1);});
