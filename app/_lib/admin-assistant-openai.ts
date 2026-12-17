import "server-only";

import type { BillingOutcome, BillingRequest } from "@/app/_lib/admin-billing-ledger";
import { admitConversationTurn, persistAdminConversation, verifyApprovedAnswerRelease, type ConversationRequest, type ConversationPersistence } from "@/app/_lib/admin-conversation-turn";
import { ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS, estimateOpenAIResponseCost } from "@/app/_lib/openai-pricing";
import type { AdminAssistantPreferences } from "@/app/_lib/admin-assistant-preferences";
import { ANSWER_MAX_MESSAGE_LENGTH, APPROVED_ANSWER_INSTRUCTIONS, APPROVED_ANSWER_OUTPUT_SCHEMA, APPROVED_ANSWER_OUTPUT_INSTRUCTIONS, renderVerifiedAnswer, parseAnswerMessages, type AnswerMessage } from "@/app/_lib/approved-answer-context";

export const ADMIN_ASSISTANT_MAX_MESSAGE_LENGTH = ANSWER_MAX_MESSAGE_LENGTH;
const REQUEST_TIMEOUT_MS = 60_000;

const instructions = APPROVED_ANSWER_INSTRUCTIONS + "\n" + APPROVED_ANSWER_OUTPUT_INSTRUCTIONS;
const outputFormat={format:{type:"json_schema",name:"approved_answer",strict:true,schema:APPROVED_ANSWER_OUTPUT_SCHEMA}} as const;
const MAX_RELEASE_BYTES = 65536;
function releasableText(text:string) {return !!text.trim()&&Buffer.byteLength(text,"utf8")<=MAX_RELEASE_BYTES&&!text.includes("\0")&&!/\p{Cs}/u.test(text);}

type Usage = { inputTokens: number; outputTokens: number; totalTokens: number };
type Failure = { ok: false; status: number; code: string };
type Success = { ok: true; billingRequestId: string; text: string; model: string; usage: Usage | null; cost: ReturnType<typeof estimateOpenAIResponseCost>; persistence: ConversationPersistence };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

// Accept a single completed assistant output_text, never refusal or mixed output.
function structuredProviderText(data:Record<string,unknown>):string|null {
  if(!Array.isArray(data.output))return null;
  let text:string|null=null;
  for(const item of data.output){
    const output=record(item);
    if(output?.type==="reasoning")continue;
    if(output?.type!=="message"||output.role!=="assistant"||!Array.isArray(output.content)||output.content.length!==1||text!==null)return null;
    const part=record(output.content[0]);
    if(part?.type!=="output_text"||typeof part.text!=="string")return null;
    text=part.text;
  }
  return text;
}

function parseUsage(value: unknown): Usage | null {
  const data = record(value);
  if (!data) return null;
  const { input_tokens, output_tokens, total_tokens } = data;
  if (typeof input_tokens !== "number" || typeof output_tokens !== "number" ||
      typeof total_tokens !== "number" ||
      ![input_tokens, output_tokens, total_tokens].every(n => Number.isSafeInteger(n) && n >= 0)) {
    return null;
  }
  return { inputTokens: input_tokens, outputTokens: output_tokens, totalTokens: total_tokens };
}

const BILLING_FINISH_FAILURE = { ok: false, status: 503, code: "BILLING_FINISH_FAILED" } as const;

function providerOutcome(provider: Record<string, unknown> | null): BillingOutcome {
  switch (provider?.status) {
    case "completed": return { status: "completed", reason: "PROVIDER_USAGE_MISSING", provider };
    case "failed": return { status: "failed", reason: "PROVIDER_FAILED", provider };
    case "incomplete": return { status: "failed", reason: "PROVIDER_INCOMPLETE", provider };
    case "cancelled": return { status: "cancelled", reason: "PROVIDER_CANCELLED", provider };
    default: return { status: "unknown", reason: "PROVIDER_TERMINAL_STATUS_MISSING", provider };
  }
}

function interrupted(signal: AbortSignal, timeout: AbortSignal, provider?: Record<string, unknown> | null): BillingOutcome {
  if (signal.aborted) return { status: "cancelled", reason: "REQUEST_ABORTED", provider };
  if (timeout.aborted) return { status: "unknown", reason: "AI_TIMEOUT", provider };
  return { status: "unknown", reason: "PROVIDER_RESULT_UNKNOWN", provider };
}

async function billingFailure(billing: BillingRequest, outcome: BillingOutcome, failure: Failure): Promise<Failure> {
  return await billing.finish(outcome) ? failure : BILLING_FINISH_FAILURE;
}

// Only call after verifying the central administrator session.
// The minimum role is a proposed knowledge classification, not a permission grant.
export async function generateAdminAssistantReply(
  preferences: AdminAssistantPreferences,
  message: string,
  signal: AbortSignal,
  actorUserId: string,
  conversation: ConversationRequest,
): Promise<Success | Failure> {
  const start = await admitConversationTurn(preferences.clientId, actorUserId, "json", signal, conversation, [{role:"user",text:message}]);
  if (!start.ok) return start;
  const {config,billing,context}=start;
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let provider: Record<string, unknown> | null = null;
  let outcome: BillingOutcome | null = null;
  try {
    if (signal.aborted) return await billingFailure(billing, interrupted(signal, timeout), { ok: false, status: 408, code: "REQUEST_ABORTED" });
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        instructions,
        text: outputFormat,
        input: context.answerInput,
        max_output_tokens: ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS,
        service_tier: "default",
        store: false,
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, timeout]),
    });
    if (!response.ok) {
      // Do not expose provider error bodies, headers, or credentials.
      await response.body?.cancel().catch(() => undefined);
      return await billingFailure(billing, { status: "failed", reason: "PROVIDER_HTTP_ERROR" }, response.status === 429
        ? { ok: false, status: 429, code: "AI_RATE_LIMITED" }
        : { ok: false, status: 502, code: "AI_PROVIDER_ERROR" });
    }
    const data = record(await response.json());
    provider = data;
    outcome = providerOutcome(data);
    if (!data || data.status !== "completed" || !Array.isArray(data.output)) {
      return await billingFailure(billing, outcome, { ok: false, status: 502, code: "AI_INCOMPLETE_RESPONSE" });
    }
    const raw = structuredProviderText(data);
    if (!await billing.finish(outcome)) return BILLING_FINISH_FAILURE;
    if (!raw || !releasableText(raw)) return {ok:false,status:502,code:"AI_INCOMPLETE_RESPONSE"};
    const text=renderVerifiedAnswer(raw,context.answerInput);
    if(text===null)return {ok:false,status:502,code:"ANSWER_EVIDENCE_INVALID"};
    const beforeSave=await verifyApprovedAnswerRelease(context,signal);
    if(beforeSave)return beforeSave;
    const persistence = await persistAdminConversation(context,message,text,billing.requestId,signal);
    const beforeDelivery=await verifyApprovedAnswerRelease(context,signal);
    if(beforeDelivery)return beforeDelivery;
    if(signal.aborted)return {ok:false,status:408,code:"REQUEST_ABORTED"};
    return {
      ok: true, billingRequestId: billing.requestId, text, persistence,
      model: typeof data.model === "string" ? data.model : config.model,
      usage: parseUsage(data.usage),
      cost: estimateOpenAIResponseCost(data.model, data.service_tier, data.usage),
    };
  } catch {
    return await billingFailure(billing, outcome ?? interrupted(signal, timeout, provider),
      signal.aborted ? { ok: false, status: 408, code: "REQUEST_ABORTED" }
        : timeout.aborted ? { ok: false, status: 504, code: "AI_TIMEOUT" }
        : { ok: false, status: 502, code: "AI_PROVIDER_ERROR" });
  }
}

// Text-only, transient conversation context. Never accept system instructions,
// tools, response IDs, model overrides, or credentials from the browser.
export type AdminAssistantMessage = AnswerMessage;
export function parseAdminAssistantMessages(value: unknown): AdminAssistantMessage[] | null {
  return parseAnswerMessages(value);
}

const MAX_SSE_EVENT_LENGTH = 256 * 1024;
const STREAM_ERROR = "AI 답변을 완료하지 못했습니다. 다시 시도해 주세요.";

// Adapt OpenAI Responses SSE to the AI SDK UI message stream protocol.
// No reasoning contents, provider errors, or credentials are forwarded.
export async function streamAdminAssistantReply(
  preferences: AdminAssistantPreferences,
  messages: AdminAssistantMessage[],
  signal: AbortSignal,
  actorUserId: string,
  conversation: ConversationRequest,
): Promise<Failure | { ok: true; response: Response }> {
  const start = await admitConversationTurn(preferences.clientId, actorUserId, "stream", signal, conversation, messages);
  if (!start.ok) return start;
  const {config,billing,context}=start;
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  let provider: Record<string, unknown> | null = null;
  let outcome: BillingOutcome | null = null;
  const cancellation = new AbortController();
  const upstreamSignal = AbortSignal.any([signal, timeout, cancellation.signal]);
  try {
    if (signal.aborted) return await billingFailure(billing, interrupted(signal, timeout), { ok: false, status: 408, code: "REQUEST_ABORTED" });
    const upstream = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      },
      body: JSON.stringify({
        model: config.model,
        instructions,
        text: outputFormat,
        input: context.answerInput,
        max_output_tokens: ADMIN_ASSISTANT_MAX_OUTPUT_TOKENS,
        service_tier: "default",
        store: false,
        stream: true,
      }),
      cache: "no-store",
      redirect: "error",
      signal: upstreamSignal,
    });
    if (!upstream.ok || !upstream.body || !upstream.headers.get("content-type")?.includes("text/event-stream")) {
      await upstream.body?.cancel().catch(() => undefined);
      return await billingFailure(billing, { status: upstream.ok ? "unknown" : "failed", reason: upstream.ok ? "PROVIDER_STREAM_INVALID" : "PROVIDER_HTTP_ERROR" }, upstream.status === 429
        ? { ok: false, status: 429, code: "AI_RATE_LIMITED" }
        : { ok: false, status: 502, code: "AI_PROVIDER_ERROR" });
    }

    const reader = upstream.body.getReader();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const textId = crypto.randomUUID();
    let cancelled = false;
    let resolveCleanup!: () => void;
    const cleanup = new Promise<void>(resolve => { resolveCleanup = resolve; });
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let textStarted = false;
        let hasText = false;
        let savedText = "";
        let oversizedText = false;
        let refusal = false;
        let completed = false;
        let streamFailed = false;
        let streamError = STREAM_ERROR;
        let buffer = "";
        const emit = (chunk: Record<string, unknown>) => {
          if (!cancelled) controller.enqueue(encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`));
        };
        const closeText = () => {
          if (textStarted) {
            emit({ type: "text-end", id: textId });
            textStarted = false;
          }
        };
        const handleEvent = async (frame: string) => {
          const payload = frame.split(/\r?\n/)
            .filter(line => line.startsWith("data:"))
            .map(line => line.slice(5).replace(/^ /, ""))
            .join("\n");
          if (!payload) return;
          if (payload === "[DONE]") throw new Error("Incomplete provider stream");
          const event = record(JSON.parse(payload));
          if (!event) throw new Error("Invalid provider event");
          if (event.type === "response.created" || event.type === "response.in_progress") {
            provider = record(event.response) ?? provider;
          }
          if (event.type === "response.output_text.delta" || event.type === "response.refusal.delta") {
            if (typeof event.delta !== "string") throw new Error("Invalid text delta");
            if(event.type === "response.refusal.delta")refusal=true;
            if (!event.delta) return;
            // Buffer privately until the terminal billing and release checks succeed.
            if (event.delta.trim()) hasText = true;
            if (!oversizedText) {
              savedText += event.delta;
              if (savedText.length > MAX_RELEASE_BYTES || Buffer.byteLength(savedText,"utf8") > MAX_RELEASE_BYTES) {oversizedText = true; savedText = "";}
            }
          } else if (event.type === "response.completed") {
            const result = record(event.response);
            provider = result ?? provider;
            outcome = providerOutcome(provider);
            if (result?.status !== "completed" || !hasText) throw new Error("Empty or incomplete response");
            if (!await billing.finish(outcome)) throw new Error("Billing finalization failed");
            if (refusal||oversizedText||!releasableText(savedText)||structuredProviderText(result)!==savedText) throw new Error("Invalid buffered answer");
            const verified=renderVerifiedAnswer(savedText,context.answerInput);
            if(verified===null){streamError="ANSWER_EVIDENCE_INVALID";throw Error("Answer evidence denied");}
            savedText=verified;
            const releaseSignal=AbortSignal.any([signal,cancellation.signal]);
            const beforeSave=await verifyApprovedAnswerRelease(context,releaseSignal);
            if(beforeSave){streamError=beforeSave.code;throw Error("Answer release denied");}
            const persistence = await persistAdminConversation(context,messages[messages.length-1].text,savedText,billing.requestId,releaseSignal);
            const beforeDelivery=await verifyApprovedAnswerRelease(context,releaseSignal);
            if(beforeDelivery){streamError=beforeDelivery.code;throw Error("Answer release denied");}
            if(cancelled||releaseSignal.aborted)throw Error("Answer release cancelled");
            emit({ type: "text-start", id: textId });
            textStarted = true;
            emit({ type: "text-delta", id: textId, delta: savedText });
            closeText();
            emit({ type: "finish", finishReason: "stop", messageMetadata: {
              clientId: preferences.clientId,
              billingRequestId: billing.requestId,
              persistence,
              model: typeof result.model === "string" ? result.model : config.model,
              usage: parseUsage(result.usage),
              cost: estimateOpenAIResponseCost(result.model, result.service_tier, result.usage),
            } });
            completed = true;
          } else if (event.type === "error" || event.type === "response.failed" || event.type === "response.incomplete" || event.type === "response.cancelled") {
            provider = record(event.response) ?? provider;
            outcome = event.type === "error" ? { status: "failed", reason: "PROVIDER_STREAM_ERROR", provider } : providerOutcome(provider);
            throw new Error("Provider response failed");
          }
        };
        const drain = async () => {
          let boundary = /\r?\n\r?\n/.exec(buffer);
          while (boundary && !completed && !cancelled) {
            if (boundary.index > MAX_SSE_EVENT_LENGTH) throw new Error("Provider event too large");
            const frame = buffer.slice(0, boundary.index);
            buffer = buffer.slice(boundary.index + boundary[0].length);
            await handleEvent(frame);
            boundary = /\r?\n\r?\n/.exec(buffer);
          }
          if (!completed && buffer.length > MAX_SSE_EVENT_LENGTH) throw new Error("Provider event too large");
        };
        try {
          emit({ type: "start", messageId: crypto.randomUUID() });
          while (!completed && !cancelled) {
            const { done, value } = await reader.read();
            if (done) {
              buffer += decoder.decode();
              await drain();
              if (!completed && !cancelled && buffer.trim()) await handleEvent(buffer);
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            await drain();
          }
          if (!completed && !cancelled) throw new Error("Incomplete provider stream");
        } catch {
          // A terminal provider event is authoritative even if the browser stops
          // receiving the answer. Otherwise cancellation/timeout is uncertain cost.
          streamFailed = true;
        } finally {
          try {
            // Stop upstream before waiting for the database. Only this processing
            // loop decides the outcome, so cancel cannot race a completed event.
            cancellation.abort();
            await reader.cancel().catch(() => undefined);
            try { reader.releaseLock(); } catch { /* Never skip ledger finalization. */ }
            const saved = await billing.finish(outcome ?? (cancelled
              ? { status: "cancelled", reason: "REQUEST_ABORTED", provider }
              : interrupted(signal, timeout, provider)));
            if (!cancelled) {
              if (streamFailed || !saved) {
                closeText();
                emit({ type: "error", errorText: streamError });
              }
              controller.enqueue(encoder.encode("data: [DONE]\n\n"));
              controller.close();
            }
          } finally {
            resolveCleanup();
          }
        }
      },
      async cancel() {
        cancelled = true;
        cancellation.abort();
        await reader.cancel().catch(() => undefined);
        await cleanup;
      },
    });
    return { ok: true, response: new Response(stream, { headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "x-vercel-ai-ui-message-stream": "v1",
      "Cache-Control": "private, no-store, no-transform",
      "X-Content-Type-Options": "nosniff",
      "X-Accel-Buffering": "no",
    } }) };
  } catch {
    return await billingFailure(billing, outcome ?? interrupted(signal, timeout, provider),
      signal.aborted ? { ok: false, status: 408, code: "REQUEST_ABORTED" }
        : timeout.aborted ? { ok: false, status: 504, code: "AI_TIMEOUT" }
        : { ok: false, status: 502, code: "AI_PROVIDER_ERROR" });
  }
}
