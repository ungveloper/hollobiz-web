import "server-only";
import { createHash } from "node:crypto";
import type { ComparisonEntry } from "@/app/_lib/learning-comparison";

export const LEARNING_PAGE_SIZE=50;
export const MAX_PAGED_LEARNING_ENTRIES=199;
export const MAX_PAGED_LEARNING_BYTES=65536;
// Deliberately not assignable to ComparisonSnapshot or AnswerCandidateContext.
// Complete means within the existing owner-visible, approved/current RPC scope,
// not semantic completeness, historical knowledge, or pending requests.
export type PagedLearningSnapshot={coverage:"complete_paginated";approvedEntries:ComparisonEntry[];snapshotFingerprint:string};
type ReadPage=(after:string|null,limit:number)=>Promise<unknown>;
const invalid=():never=>{throw Error("PAGED_LEARNING_INVALID");};
// A local, validated collector limit is distinct from a database error string.
export class PagedLearningOverflow extends Error {
  constructor(){super("PAGED_LEARNING_TOO_LARGE");}
}
const tooLarge=():never=>{throw new PagedLearningOverflow();};
const uuid=(v:unknown):v is string=>typeof v==="string"&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(v);
const text=(v:unknown):v is string=>typeof v==="string"&&!!v.trim()&&!v.includes("\0")&&!/\p{Cs}/u.test(v);
const exact=(v:unknown,keys:readonly string[]):v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k));
const fingerprint=(serialized:string)=>createHash("sha256").update("learning-complete-paged-v1\0","utf8").update(serialized,"utf8").digest("hex");
export function assertPagedLearningNotAborted(signal:AbortSignal){if(signal.aborted)throw Error("REQUEST_ABORTED");}
function parseEntry(value:unknown,after:string|null):ComparisonEntry {
  if(!exact(value,["entryId","revisionNo","title","content"])||!uuid(value.entryId)||(after!==null&&value.entryId<=after)||typeof value.revisionNo!=="number"||!Number.isSafeInteger(value.revisionNo)||value.revisionNo<1||value.revisionNo>2147483647||!text(value.title)||[...value.title].length>300||!text(value.content))return invalid();
  return {entryId:value.entryId,revisionNo:value.revisionNo,title:value.title,content:value.content};
}
// Caller must use one authorized repeatable-read transaction for every page.
// The only completion signal is a short page from the trusted cursor RPC.
// 200th row is a lookahead, never returned; no partial/truncated success.
export async function collectPagedLearningSnapshot(readPage:ReadPage,signal:AbortSignal):Promise<PagedLearningSnapshot>{
  const entries:ComparisonEntry[]=[];let cursor:string|null=null,bytes=2;
  for(let page=0;page<4;page++){
    assertPagedLearningNotAborted(signal);
    const raw=await readPage(cursor,LEARNING_PAGE_SIZE);
    assertPagedLearningNotAborted(signal);
    if(!Array.isArray(raw)||raw.length>LEARNING_PAGE_SIZE)return invalid();
    for(const value of raw as unknown[]){
      const entry=parseEntry(value,cursor);
      if(entries.length>=MAX_PAGED_LEARNING_ENTRIES)return tooLarge();
      bytes+=Buffer.byteLength(JSON.stringify(entry),"utf8")+(entries.length?1:0);
      if(bytes>MAX_PAGED_LEARNING_BYTES)return tooLarge();
      entries.push(entry);cursor=entry.entryId;
    }
    if(raw.length<LEARNING_PAGE_SIZE){
      const serialized=JSON.stringify(entries);
      if(Buffer.byteLength(serialized,"utf8")!==bytes)return invalid();
      const snapshotFingerprint=fingerprint(serialized);
      return {coverage:"complete_paginated",approvedEntries:entries,snapshotFingerprint};
    }
  }
  return tooLarge();
}

// Internal, deterministic review hints only. A matching string is not semantic
// identity; no match is NOT a novelty decision. Digest is not proof of coverage
// or authorization; use only a live authorized collector result. Future writer
// must independently reread the exact complete data under its mutation lock.
export function findPagedLearningEvidenceMatches(snapshot:unknown,evidence:unknown) {
  if(!text(evidence)||[...evidence].length>500||!exact(snapshot,["coverage","approvedEntries","snapshotFingerprint"])||snapshot.coverage!=="complete_paginated"||!Array.isArray(snapshot.approvedEntries)||typeof snapshot.snapshotFingerprint!=="string")return invalid();
  if(snapshot.approvedEntries.length>MAX_PAGED_LEARNING_ENTRIES)return tooLarge();
  const entries:ComparisonEntry[]=[];let after:string|null=null,bytes=2;
  for(const raw of snapshot.approvedEntries as unknown[]){
    const entry=parseEntry(raw,after);
    bytes+=Buffer.byteLength(JSON.stringify(entry),"utf8")+(entries.length?1:0);
    if(bytes>MAX_PAGED_LEARNING_BYTES)return tooLarge();
    entries.push(entry);after=entry.entryId;
  }
  if(fingerprint(JSON.stringify(entries))!==snapshot.snapshotFingerprint)return invalid();
  const normalize=(value:string)=>value.normalize("NFC").replace(/\s+/gu," ").trim();
  const normalized=normalize(evidence);
  return {coverage:"complete_paginated" as const,exactDuplicateIds:entries.filter(e=>e.content===evidence).map(e=>e.entryId),normalizedDuplicateIds:entries.filter(e=>normalize(e.content)===normalized).map(e=>e.entryId),snapshotFingerprint:snapshot.snapshotFingerprint};
}
