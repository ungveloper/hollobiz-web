import "server-only";

// These fields are literal excerpts, NOT a semantic identity, a permission, or a proof
// that two conditions are disjoint. Preserve signs, units, qualifiers and wording.
const fields = ["subject", "condition", "value", "unit"] as const;
export type LearningFactContext = Record<(typeof fields)[number], string | null>;
const nullableText = {type:["string","null"]} as const;
export const LEARNING_FACT_CONTEXT_SCHEMA = {
  type:"object", properties:{subject:nullableText,condition:nullableText,value:nullableText,unit:nullableText},
  required:fields, additionalProperties:false,
} as const;
export const LEARNING_FACT_CONTEXT_INSTRUCTIONS = [
  "For every proposed fact include context: subject, condition, value, unit. Each is null or a literal contiguous excerpt of that fact's evidence, never a paraphrase or a fact from a different message. Do not invent a subject, condition, unit, or default scope. Null means not explicitly established, not all people or all times.",
  "Subject is the explicit affected person, service, object or location; condition includes explicit days, dates, applicability, negation and exceptions; value includes the literal measurement or assertion with qualifiers such as from, up to, only, not, approximately. Unit is a literal explicit unit and may overlap value. If no single excerpt safely captures all material conditions or qualifications, use null for that field and choose uncertain when the ambiguity matters. Keep the complete evidence unchanged.",
  "Compare the full evidence and existing entry, not just the extracted words: same scope and same value may be duplicate; same scope and incompatible value may be conflict or explicit update; different conditions may be separate only when their applicability is clearly established. Do not treat a missing condition, a changed unit, a range, or differing strings as proof of disjoint scope. Keep uncertain if equivalence, overlap, or the intended correction cannot be established. No automatic identity, approval, merge or overwrite.",
  "Examples: in '외래 환자는 평일 오전 9시부터 진료', subject='외래 환자', condition='평일', value='오전 9시부터', unit=null is a possible extraction. In '검사비 10만원부터', preserve '10만원부터', not just '10'. '평일' vs '토요일' can suggest different applicability; exceptions and overlapping ranges must still be reviewed.",
].join("\n");

export function parseLearningFactContext(value: unknown, evidence: string): LearningFactContext | null {
  if (typeof evidence !== "string" || !evidence.trim() || [...evidence].length > 500 || /\p{Cs}/u.test(evidence)) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string,unknown>;
  if (Object.keys(record).length !== fields.length || !fields.every(key=>Object.hasOwn(record,key))) return null;
  const result:LearningFactContext={subject:null,condition:null,value:null,unit:null};
  for (const key of fields) {
    const part=record[key];
    if (part===null) continue;
    if(typeof part!=="string" || !part || part!==part.trim() || [...part].length>160 || (/\p{Cs}/u.test(part) || [...part].some(ch=>ch.charCodeAt(0)<32||ch.charCodeAt(0)===127)) || !evidence.includes(part)) return null;
    result[key]=part;
  }
  if(result.unit!==null && result.value===null)return null;
  return result;
}
