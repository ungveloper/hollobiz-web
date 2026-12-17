import "server-only";
import { makeComparisonSnapshot, type ComparisonEntry } from "@/app/_lib/learning-comparison";
import { LEARNING_SEARCH_LIMIT, parseLearningSearchResult, type LearningSearchResult } from "@/app/_lib/learning-search-context";

// Intentionally NOT ComparisonSnapshot. Candidate coverage is incomplete even
// when the lexical result is not truncated or contains no matches.
export type AnswerCandidateContext = {coverage:"candidate_only";search:LearningSearchResult;entries:ComparisonEntry[]};
export function makeAnswerCandidateContext(raw:unknown,rows:unknown):AnswerCandidateContext {
  const search=raw&&typeof raw==="object"&&!Array.isArray(raw)&&Object.keys(raw).length===2&&
    (raw as Record<string,unknown>).status==="not_queried"&&(raw as Record<string,unknown>).coverage==="candidate_only"
    ? {status:"not_queried",coverage:"candidate_only"} as const:parseLearningSearchResult(raw,LEARNING_SEARCH_LIMIT);
  if(!Array.isArray(rows)||rows.length>LEARNING_SEARCH_LIMIT)throw Error("ANSWER_CANDIDATES_INVALID");
  // Reuse shape/byte validation ONLY, not the complete-snapshot semantic contract.
  const {entries}=makeComparisonSnapshot(rows);
  if(search.status!=="ok"){
    if(entries.length!==0)throw Error("ANSWER_CANDIDATES_INVALID");
  }else if(entries.length!==search.candidates.length||search.candidates.some(c=>!entries.some(e=>e.entryId===c.entryId&&e.revisionNo===c.revisionNo))){
    throw Error("ANSWER_CANDIDATES_INVALID");
  }
  return {coverage:"candidate_only",search,entries};
}
