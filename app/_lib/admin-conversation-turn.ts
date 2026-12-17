import "server-only";
import { admitAdminAssistant, withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { resolveNewClientRuntime, type NewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { getClientOpenAIConfig } from "@/app/_lib/client-infrastructure";
import { checkConversationWriter, makeConversationTurn, resolveConversationWriter, sameConversationWriter, saveCompletedConversation, type ConversationWriter, type ConversationTurn } from "@/app/_lib/client-conversation-writer";
import type { StoredConversationIntent } from "@/app/_lib/conversation-intent";
import { PagedLearningOverflow } from "@/app/_lib/paged-learning-comparison";
import type { LearningCatalog } from "@/app/_lib/learning-structure";
import { learningPlanEntries, type LearningPlanSnapshot } from "@/app/_lib/learning-comparison";
import { LEARNING_COMPARISON_PLAN_INSTRUCTIONS, LEARNING_COMPARISON_PLAN_SCHEMA, parseComparedLearningPlan, type ComparedLearningPlan } from "@/app/_lib/learning-comparison-plan";
import { readAnswerCandidateContext, readLearningCatalog, readLearningComparisonContext, readPagedLearningComparisonContext, resolveKnowledgeReader, type KnowledgeReader } from "@/app/_lib/client-knowledge-reader";
import { LEARNING_SEARCH_CONTEXT_INSTRUCTIONS, type LearningSearchResult } from "@/app/_lib/learning-search-context";
import { ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS } from "@/app/_lib/openai-pricing";
import type { BillingOutcome } from "@/app/_lib/admin-billing-ledger";
import { buildAdaptiveAnswerInput, parseAnswerMessages, type AnswerMessage } from "@/app/_lib/approved-answer-context";

export type ConversationRequest = {token:unknown; verifyRoot:()=>Promise<boolean>};
type Config = {apiKey:string;model:string};
type Context = {id:string;actor:string;writer:ConversationWriter;turn:ConversationTurn;config:Config;fingerprint:string|null;request:ConversationRequest;answerInput:string;answerMessages:AnswerMessage[];answerReader:KnowledgeReader};
type Failure = {ok:false;status:number;code:string};
const fail=(status:number,code:string):Failure=>({ok:false,status,code});
const sameConfig=(a:Config,b:Config|null)=>!!b&&a.apiKey===b.apiKey&&a.model===b.model;
const runtimeMatches=(writer:ConversationWriter,runtime:NewClientRuntime|null)=>runtime===null?isBudgetClient(writer.id):runtime.id===writer.id&&runtime.project===writer.project&&runtime.host===writer.host&&runtime.ca===writer.ca;
export async function admitConversationTurn(id:string,actor:string,mode:"json"|"stream",signal:AbortSignal,request:ConversationRequest,messages:readonly AnswerMessage[]) {
  const parsed=parseAnswerMessages(messages);
  if(!parsed)return fail(400,"INVALID_REQUEST");
  let context:Context|undefined;
  const admitted=await admitAdminAssistant(id,actor,mode,signal,async(config,runtime)=>{
    if(!await request.verifyRoot())return fail(401,"UNAUTHORIZED");
    const writer=resolveConversationWriter(id);
    if(!writer||!runtimeMatches(writer,runtime))return fail(503,"CONVERSATION_NOT_CONFIGURED");
    const turn=makeConversationTurn(writer,actor,request.token);
    if(!turn)return fail(400,"INVALID_CONVERSATION");
    const fingerprint=runtime?runtimeFingerprint(runtime):null;
    if(runtime&&!fingerprint)return fail(409,"CONNECTION_REVERIFY_REQUIRED");
    try{await checkConversationWriter(writer);}catch{return fail(503,"CONVERSATION_NOT_CONFIGURED");}
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    if(!await request.verifyRoot())return fail(401,"UNAUTHORIZED");
    // Existing platform-root operation only. Owner-visible read, not the browser's minimumRole.
    const reader=resolveKnowledgeReader(id);
    if(!reader||reader.id!==writer.id||reader.project!==writer.project||reader.host!==writer.host||reader.ca!==writer.ca)return fail(503,"KNOWLEDGE_UNAVAILABLE");
    let answerInput:string;
    try{answerInput=await buildAdaptiveAnswerInput(parsed,()=>readLearningComparisonContext(reader,parsed[parsed.length-1].text),()=>readAnswerCandidateContext(reader,"owner",parsed[parsed.length-1].text),signal);}catch{return signal.aborted?fail(408,"REQUEST_ABORTED"):fail(503,"KNOWLEDGE_UNAVAILABLE");}
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    if(!await request.verifyRoot())return fail(401,"UNAUTHORIZED");
    if(!sameConversationWriter(writer,resolveConversationWriter(id))||!sameConversationWriter(reader,resolveKnowledgeReader(id)))return fail(409,"CONNECTION_REVERIFY_REQUIRED");
    context={id,actor,writer,turn,config:{apiKey:config.apiKey,model:config.model},fingerprint,request,answerInput,answerMessages:parsed,answerReader:reader};
    return null;
  });
  if(!admitted.ok)return admitted;
  if(!context){await admitted.billing.finish({status:"failed",reason:"CONVERSATION_CONTEXT_MISSING"});return fail(503,"CONVERSATION_NOT_CONFIGURED");}
  return {...admitted,context};
}
function matches(ctx:Context,config:Config,runtime:NewClientRuntime|null) {
  return sameConfig(ctx.config,config)&&runtimeMatches(ctx.writer,runtime)&&(!runtime?ctx.fingerprint===null:runtimeFingerprint(runtime)===ctx.fingerprint)&&sameConversationWriter(ctx.writer,resolveConversationWriter(ctx.id));
}
// Release checks never reserve AI budget or call a provider. Independently rebuild
// the same complete/candidate-only authorized input before persistence and delivery.
export async function verifyApprovedAnswerRelease(ctx:Context,signal:AbortSignal):Promise<Failure|null> {
  const denied=()=>fail(409,"ANSWER_CONTEXT_CHANGED");
  if(signal.aborted)return fail(408,"REQUEST_ABORTED");
  try{return await withRuntimeLock<Failure|null>(ctx.id,async sql=>{
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    if(!await ctx.request.verifyRoot())return fail(401,"UNAUTHORIZED");
    const [state]=await sql<{status:string|null}[]>`select platform.client_runtime_state_v1(${ctx.id},${ctx.actor}::uuid) as status`;
    const legacy=isBudgetClient(ctx.id);
    if(state?.status!=="active"&&!(legacy&&state?.status==="provisioning"))return denied();
    const runtime=legacy?null:resolveNewClientRuntime(ctx.id),config=legacy?getClientOpenAIConfig(ctx.id):runtime;
    if(!config||!matches(ctx,config,runtime))return denied();
    if(runtime){const [row]=await sql<{allowed:boolean}[]>`select platform.authorize_new_client_budget_v1(${ctx.id},${ctx.actor}::uuid,${runtime.project},${runtime.model},${ctx.fingerprint}) as allowed`;if(row?.allowed!==true)return denied();}
    const reader=resolveKnowledgeReader(ctx.id);
    if(!reader||!sameConversationWriter(ctx.answerReader,reader))return denied();
    const fresh=await buildAdaptiveAnswerInput(ctx.answerMessages,()=>readLearningComparisonContext(reader,ctx.answerMessages[ctx.answerMessages.length-1].text),()=>readAnswerCandidateContext(reader,"owner",ctx.answerMessages[ctx.answerMessages.length-1].text),signal);
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    if(!await ctx.request.verifyRoot())return fail(401,"UNAUTHORIZED");
    const currentRuntime=legacy?null:resolveNewClientRuntime(ctx.id),currentConfig=legacy?getClientOpenAIConfig(ctx.id):currentRuntime;
    if(!currentConfig||!matches(ctx,currentConfig,currentRuntime)||!sameConversationWriter(reader,resolveKnowledgeReader(ctx.id))||fresh!==ctx.answerInput)return denied();
    return signal.aborted?fail(408,"REQUEST_ABORTED"):null;
  });}catch{return signal.aborted?fail(408,"REQUEST_ABORTED"):fail(503,"KNOWLEDGE_UNAVAILABLE");}
}
const record=(value:unknown):Record<string,unknown>|null=>value&&typeof value==="object"&&!Array.isArray(value)?value as Record<string,unknown>:null;
// Classification is a distinct, fully reserved and settled provider request. No retry, no fallback.
// A denial or failed classification leaves the completed answer eligible for unclassified storage.
type Classification = {intent:StoredConversationIntent;overflowReader?:KnowledgeReader;draft?:{plan:ComparedLearningPlan;billingId:string;reader:KnowledgeReader;snapshot:LearningPlanSnapshot;catalog:LearningCatalog}};
async function classify(ctx:Context,input:string,signal:AbortSignal):Promise<Classification> {
  const unclassified:Classification={intent:"unclassified"};
  if(signal.aborted)return unclassified;
  let catalog:LearningCatalog|undefined,reader:KnowledgeReader|undefined,snapshot:LearningPlanSnapshot|undefined,search:LearningSearchResult|undefined;
  let overflow=false;
  const start=await admitAdminAssistant(ctx.id,ctx.actor,"json",signal,async(config,runtime)=>{
    if(!await ctx.request.verifyRoot())return fail(401,"UNAUTHORIZED");
    if(!matches(ctx,config,runtime))return fail(409,"CONNECTION_REVERIFY_REQUIRED");
    const candidate=resolveKnowledgeReader(ctx.id);
    if(!candidate||candidate.id!==ctx.writer.id||candidate.project!==ctx.writer.project||candidate.host!==ctx.writer.host||candidate.ca!==ctx.writer.ca)return fail(503,"KNOWLEDGE_UNAVAILABLE");
    // This internal root-only classification uses owner-visible approved metadata, not a browser-selected role.
    try {
      catalog=await readLearningCatalog(candidate,"owner");
      try {const context=await readLearningComparisonContext(candidate,input);snapshot=context.snapshot;search=context.search;}
      catch(error){
        if(signal.aborted||!(error instanceof Error)||!(error.message==="LEARNING_COMPARISON_TOO_LARGE"||error.message==="KNOWLEDGE_RESULT_TOO_LARGE"))throw error;
        let expanded:Awaited<ReturnType<typeof readPagedLearningComparisonContext>>|undefined;
        try {expanded=await readPagedLearningComparisonContext(candidate,input,signal);}
        catch(pagedError){
          if(!(pagedError instanceof PagedLearningOverflow)||signal.aborted)throw pagedError;
          overflow=true;
        }
        if(expanded){
          // Use the catalog, search and complete pages from the SAME read transaction.
          if(expanded.snapshot.coverage!=="complete_paginated")throw Error("PAGED_LEARNING_INVALID");
          learningPlanEntries(expanded.snapshot);
          snapshot=expanded.snapshot;catalog=expanded.catalog;search=expanded.search;
        }
      }
      reader=candidate;
    }catch{return fail(503,"KNOWLEDGE_UNAVAILABLE");}
    if(signal.aborted)return fail(408,"REQUEST_ABORTED");
    if(!await ctx.request.verifyRoot())return fail(401,"UNAUTHORIZED");
    if(!sameConversationWriter(candidate,resolveKnowledgeReader(ctx.id))||!matches(ctx,config,runtime))return fail(409,"CONNECTION_REVERIFY_REQUIRED");
    if(overflow)return fail(409,"LEARNING_REVIEW_OVERFLOW");
    return null;
  });
  if(!start.ok){
    if(overflow&&reader&&!signal.aborted&&start.code==="LEARNING_REVIEW_OVERFLOW")return {intent:"review_overflow",overflowReader:reader};
    return unclassified;
  }
  if(!catalog||!reader||!snapshot||!search){await start.billing.finish({status:"failed",reason:"CLASSIFIER_CATALOG_MISSING"});return unclassified;}
  let outcome:BillingOutcome={status:"unknown",reason:"CLASSIFIER_RESULT_UNKNOWN"};
  let plan:ComparedLearningPlan|null=null;
  const timeout=AbortSignal.timeout(15000);
  try{
    if(signal.aborted){outcome={status:"cancelled",reason:"REQUEST_ABORTED"};}
    else{
      const r=await fetch("https://api.openai.com/v1/responses",{method:"POST",headers:{Authorization:`Bearer ${start.config.apiKey}`,"Content-Type":"application/json"},body:JSON.stringify({model:start.config.model,instructions:LEARNING_COMPARISON_PLAN_INSTRUCTIONS+"\n"+LEARNING_SEARCH_CONTEXT_INSTRUCTIONS,input:JSON.stringify({message:input,catalog,approved_entries:"coverage" in snapshot?snapshot.approvedEntries:snapshot.entries,lexical_search:search}),max_output_tokens:Math.min(ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS,1024),service_tier:"default",store:false,text:{format:{type:"json_schema",name:"learning_structure_comparison",strict:true,schema:LEARNING_COMPARISON_PLAN_SCHEMA}}}),cache:"no-store",redirect:"error",signal:AbortSignal.any([signal,timeout])});
      if(!r.ok){await r.body?.cancel().catch(()=>undefined);outcome={status:"failed",reason:"CLASSIFIER_HTTP_ERROR"};}
      else{
        const data=record(await r.json());
        outcome={status:data?.status==="completed"?"completed":data?.status==="cancelled"?"cancelled":data?.status==="failed"||data?.status==="incomplete"?"failed":"unknown",reason:"CLASSIFIER_USAGE_MISSING",provider:data};
        if(data?.status==="completed"&&Array.isArray(data.output)){
          const parts:string[]=[];let refusal=false;
          for(const item of data.output){const m=record(item);if(m?.type!=="message"||m.role!=="assistant"||!Array.isArray(m.content))continue;for(const part of m.content){const p=record(part);if(p?.type==="refusal")refusal=true;else if(p?.type==="output_text"&&typeof p.text==="string")parts.push(p.text);}}
          if(!refusal&&parts.length===1)plan=parseComparedLearningPlan(parts[0],catalog,input,snapshot);
        }
      }
    }
  }catch{outcome={status:signal.aborted?"cancelled":"unknown",reason:signal.aborted?"REQUEST_ABORTED":timeout.aborted?"CLASSIFIER_TIMEOUT":"CLASSIFIER_RESULT_UNKNOWN"};}
  if(!await start.billing.finish(outcome)||outcome.status!=="completed"||!plan)return unclassified;
  return {intent:plan.intent,...(plan.proposals.length?{draft:{plan,billingId:start.billing.requestId,reader,snapshot,catalog}}:{})};
}
export type ConversationPersistence = {status:"saved"|"review_required";intent:StoredConversationIntent;conversationToken:string}|{status:"not_saved";intent:StoredConversationIntent};
// Only after the answer's terminal billing commit. Never throw into provider retry/error handling.
export async function persistAdminConversation(ctx:Context,input:string,output:string,billingId:string,signal:AbortSignal):Promise<ConversationPersistence> {
  let intent:StoredConversationIntent="unclassified";
  const notSaved=():ConversationPersistence=>({status:"not_saved",intent});
  try{
    if(signal.aborted||!input.trim()||input.length>4000||Buffer.byteLength(input)>16000||!output.trim()||Buffer.byteLength(output)>65536)return notSaved();
    const classified=await classify(ctx,input,signal);
    intent=classified.intent;
    if(signal.aborted)return notSaved();
    return await withRuntimeLock<ConversationPersistence>(ctx.id,async sql=>{
      if(signal.aborted||!await ctx.request.verifyRoot())return notSaved();
      const [state]=await sql<{status:string|null}[]>`select platform.client_runtime_state_v1(${ctx.id},${ctx.actor}::uuid) as status`;
      const legacy=isBudgetClient(ctx.id);
      if(state?.status!=="active"&&!(legacy&&state?.status==="provisioning"))return notSaved();
      const runtime=legacy?null:resolveNewClientRuntime(ctx.id),config=legacy?getClientOpenAIConfig(ctx.id):runtime;
      if(!config||!matches(ctx,config,runtime))return notSaved();
      if(runtime){const [row]=await sql<{allowed:boolean}[]>`select platform.authorize_new_client_budget_v1(${ctx.id},${ctx.actor}::uuid,${runtime.project},${runtime.model},${ctx.fingerprint}) as allowed`;if(row?.allowed!==true)return notSaved();}
      if(signal.aborted||!await ctx.request.verifyRoot())return notSaved();
      if(classified.draft&&!sameConversationWriter(classified.draft.reader,resolveKnowledgeReader(ctx.id)))return notSaved();
      if(intent==="review_overflow"&&(!classified.overflowReader||classified.draft||!sameConversationWriter(classified.overflowReader,resolveKnowledgeReader(ctx.id))))return notSaved();
      const saved=await saveCompletedConversation(ctx.writer,ctx.actor,ctx.turn,input,output,intent,billingId,classified.draft);
      return {status:saved==="REVIEW_REQUIRED"||intent==="review_overflow"?"review_required":"saved",intent,conversationToken:ctx.turn.token};
    });
  }catch{return notSaved();}
}
