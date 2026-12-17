import "server-only";
import { LEARNING_STRUCTURE_SCHEMA, LEARNING_STRUCTURE_INSTRUCTIONS, parseLearningStructure, type LearningStructure, type LearningCatalog, type LearningFact } from "@/app/_lib/learning-structure";
import { LEARNING_COMPARISON_SCHEMA, LEARNING_COMPARISON_INSTRUCTIONS, parseLearningComparison, parsePagedLearningComparison, comparisonSnapshotCurrent, type LearningPlanSnapshot, type LearningComparison } from "@/app/_lib/learning-comparison";

import { LEARNING_FACT_CONTEXT_SCHEMA, LEARNING_FACT_CONTEXT_INSTRUCTIONS, parseLearningFactContext, type LearningFactContext } from "@/app/_lib/learning-fact-context";

const proposal = LEARNING_STRUCTURE_SCHEMA.properties.proposals.items;
const fact = proposal.properties.facts.items;
export const LEARNING_COMPARISON_PLAN_SCHEMA = {...LEARNING_STRUCTURE_SCHEMA, properties:{...LEARNING_STRUCTURE_SCHEMA.properties,proposals:{...LEARNING_STRUCTURE_SCHEMA.properties.proposals,items:{...proposal,properties:{...proposal.properties,facts:{...proposal.properties.facts,items:{...fact,properties:{...fact.properties,comparison:LEARNING_COMPARISON_SCHEMA,context:LEARNING_FACT_CONTEXT_SCHEMA},required:[...fact.required,"comparison","context"]}}}}}}} as const;
export const LEARNING_COMPARISON_PLAN_INSTRUCTIONS = LEARNING_STRUCTURE_INSTRUCTIONS + "\n" + LEARNING_COMPARISON_INSTRUCTIONS + "\nEvery proposed fact must include a comparison against approved_entries. Never copy existing content into a proposal. If evidence or context does not establish identity, choose uncertain. Do not infer that an empty approved snapshot includes pending drafts." + "\n" + LEARNING_FACT_CONTEXT_INSTRUCTIONS;
export type ComparedFact = LearningFact & {comparison:LearningComparison;context:LearningFactContext};
export type ComparedLearningPlan = Omit<LearningStructure,"proposals"> & {proposals:(Omit<LearningStructure["proposals"][number],"facts"> & {facts:ComparedFact[]})[]};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
// The original strict structure parser remains authoritative. Only the new comparison
// and context fields are stripped, validated separately and joined back by fact position.
export function parseComparedLearningPlan(text:unknown,catalog:LearningCatalog,input:string,snapshot:LearningPlanSnapshot):ComparedLearningPlan|null {
  if(typeof text!=="string"||Buffer.byteLength(text)>32768)return null;
  try {
    const value:unknown=JSON.parse(text);
    if(!record(value)||!Array.isArray(value.proposals)||value.proposals.length>8)return null;
    const comparisons:{comparison:LearningComparison;context:LearningFactContext}[][]=[];
    const proposals=value.proposals.map((p:unknown)=>{
      if(!record(p)||!Array.isArray(p.facts)||p.facts.length>8)throw Error("INVALID_PROPOSAL");
      const items:{comparison:LearningComparison;context:LearningFactContext}[]=[];
      const facts=p.facts.map((f:unknown)=>{
        if(!record(f)||typeof f.evidence!=="string")throw Error("INVALID_FACT");
        const {comparison,context,...rest}=f;
        const checked="coverage" in snapshot?parsePagedLearningComparison(comparison,f.evidence,snapshot):parseLearningComparison(comparison,f.evidence,snapshot);
        if(!checked)throw Error("INVALID_COMPARISON");
        const checkedContext=parseLearningFactContext(context,f.evidence);
        if(!checkedContext)throw Error("INVALID_FACT_CONTEXT");
        items.push({comparison:checked,context:checkedContext});return rest;
      });
      comparisons.push(items);return {...p,facts};
    });
    const parsed=parseLearningStructure(JSON.stringify({...value,proposals}),catalog,input);
    if(!parsed)return null;
    return {...parsed,proposals:parsed.proposals.map((p,i)=>({...p,facts:p.facts.map((f,j)=>({...f,...comparisons[i][j]}))}))};
  } catch {return null;}
}
export function comparedPlanCurrent(plan:ComparedLearningPlan,snapshot:LearningPlanSnapshot):boolean {
  if (!("coverage" in snapshot)) return plan.proposals.every(p=>p.facts.every(f=>comparisonSnapshotCurrent(f.comparison,snapshot)&&parseLearningFactContext(f.context,f.evidence)!==null));
  // Recompute the full assessment metadata, including all duplicate hints and
  // the original comparison-v1 digest; no subset or fabricated target is accepted.
  try {
    return plan.proposals.every(p=>p.facts.length>0&&p.facts.every(f=>{
      const checked=parsePagedLearningComparison({kind:f.comparison.kind,target_entry_ids:f.comparison.targets.map(t=>t.entryId)},f.evidence,snapshot);
      return checked!==null&&JSON.stringify(checked)===JSON.stringify(f.comparison)&&parseLearningFactContext(f.context,f.evidence)!==null;
    }));
  } catch { return false; }
}
