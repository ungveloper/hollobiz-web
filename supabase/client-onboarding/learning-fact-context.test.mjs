import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {runInThisContext} from 'node:vm';
import {createRequire} from 'node:module';
import ts from 'typescript';

const nativeRequire=createRequire(import.meta.url), modules=new Map();
function load(name){
 if(modules.has(name))return modules.get(name).exports;
 const source=fs.readFileSync(new URL('../../app/_lib/'+name+'.ts',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{target:ts.ScriptTarget.ES2017,module:ts.ModuleKind.CommonJS,esModuleInterop:true},reportDiagnostics:true});
 assert.equal(compiled.diagnostics.length,0);
 const mockModule={exports:{}};modules.set(name,mockModule);
 const factory=runInThisContext('(function(require,module,exports){\n'+compiled.outputText+'\n})');
 factory(id=>id==='server-only'?{}:id.startsWith('@/app/_lib/')?load(id.slice('@/app/_lib/'.length)):nativeRequire(id),mockModule,mockModule.exports);
 return mockModule.exports;
}
const {parseLearningFactContext:parse,LEARNING_FACT_CONTEXT_SCHEMA:schema}=load('learning-fact-context');
const evidence='외래 환자는 평일 오전 9시부터 진료';
const context={subject:'외래 환자',condition:'평일',value:'오전 9시부터',unit:'시'};
const empty={subject:null,condition:null,value:null,unit:null};
test('literal Korean subject, condition, qualified value and unit',()=>{assert.deepEqual(parse(context,evidence),context);assert.notEqual(parse(context,evidence),context);});
test('explicit unknowns remain null, not universal scope',()=>assert.deepEqual(parse(empty,evidence),empty));
test('different day and amount preserved without canonical equivalence',()=>{const b={...context,condition:'토요일',value:'오전 10시부터'};assert.deepEqual(parse(b,'외래 환자는 토요일 오전 10시부터 진료'),b);assert.equal(parse(b,evidence),null);});
test('qualifiers, signs and units kept verbatim',()=>{const a={...empty,value:'-10만원부터',unit:'만원'};assert.deepEqual(parse(a,'검사비 -10만원부터'),a);assert.equal(parse({...a,value:'10만 원'},'검사비 -10만원부터'),null);});
test('reject extra and missing keys and non-string values',()=>{for(const v of [{...context,extra:null},{subject:null,condition:null,value:null},{...context,value:9},[],null,{...context,unit:[]}])assert.equal(parse(v,evidence),null);});
test('reject invented or cross-fact excerpts and unit without value',()=>{for(const v of [{...context,subject:'입원 환자'},{...context,condition:'토요일'},{...empty,unit:'시'}])assert.equal(parse(v,evidence),null);});
test('reject empty, whitespace-edged and control-containing excerpts',()=>{for(const s of ['', ' ', ' 평일','평일 ', '\u3000평일','평일\u007f','평일\n'])assert.equal(parse({...empty,condition:s},s+' 진료'),null);});
test('Unicode code-point limits and malformed Unicode',()=>{const s='가'.repeat(160);assert.deepEqual(parse({...empty,value:s},s),{...empty,value:s});assert.equal(parse({...empty,value:s+'가'},s+'가'),null);assert.equal(parse({...empty,value:'\ud800'},'\ud800'),null);assert.equal(parse(empty,'가'.repeat(501)),null);});
test('NFC-equivalent but nonliteral characters are not substituted',()=>{assert.equal(parse({...empty,subject:'가'},'가 진료'),null);assert.deepEqual(parse({...empty,subject:'가'},'가 진료'),{...empty,subject:'가'});});
test('strict response schema includes exactly four nullable fields',()=>{assert.deepEqual([...schema.required],['subject','condition','value','unit']);assert.equal(schema.additionalProperties,false);for(const p of Object.values(schema.properties))assert.deepEqual([...p.type],['string','null']);});
// Exercise the actual classifier plan parser, not a separate mock parser.
const {parseComparedLearningPlan,comparedPlanCurrent,LEARNING_COMPARISON_PLAN_SCHEMA}=load('learning-comparison-plan');
const catalog={categories:[],attributes:[]}, snapshot={entries:[]};
const rawFact={evidence,suggested_minimum_role:'owner',uncertain:false,comparison:{kind:'new',target_entry_ids:[]},context};
const rawPlan={intent:'learning',proposals:[{category_id:null,new_category_name:'진료 안내',evidence,attributes:[],facts:[rawFact]}]};
const parsePlan=(v,input=evidence)=>parseComparedLearningPlan(JSON.stringify(v),catalog,input,snapshot);
test('actual compared plan includes context, verified comparison and server revision metadata',()=>{const p=parsePlan(rawPlan);assert.ok(p);assert.deepEqual(p.proposals[0].facts[0].context,context);assert.equal(p.proposals[0].base_revision_no,null);assert.equal(p.proposals[0].facts[0].comparison.kind,'new');assert.equal(comparedPlanCurrent(p,snapshot),true);assert.ok(LEARNING_COMPARISON_PLAN_SCHEMA.properties.proposals.items.properties.facts.items.required.includes('context'));});
test('actual compared plan rejects missing context and unsupported extra fields',()=>{const missing={...rawFact};delete missing.context;for(const f of [missing,{...rawFact,context:{...context,condition:'토요일'}},{...rawFact,extra:1}])assert.equal(parsePlan({...rawPlan,proposals:[{...rawPlan.proposals[0],facts:[f]}]}),null);});
test('actual plan cannot use evidence from another fact, even in same input',()=>{const other='토요일에는 오전 10시부터 진료';const p={...rawPlan,proposals:[{...rawPlan.proposals[0],evidence:evidence+' '+other,facts:[{...rawFact,context:{...context,condition:'토요일'}}]}]};assert.equal(parsePlan(p,evidence+' '+other),null);});
test('writer freshness gate independently rejects altered context',()=>{const p=parsePlan(rawPlan);assert.ok(p);p.proposals[0].facts[0].context.condition='토요일';assert.equal(comparedPlanCurrent(p,snapshot),false);});
