import "server-only";

import { estimateOpenAIResponseCost } from "@/app/_lib/openai-pricing";
import { getClientOpenAIConfig } from "@/app/_lib/client-infrastructure";
import type { AdminAssistantPreferences } from "@/app/_lib/admin-assistant-preferences";

export const ADMIN_ASSISTANT_MAX_MESSAGE_LENGTH = 4000;
const MAX_OUTPUT_TOKENS = 1024;
const REQUEST_TIMEOUT_MS = 60_000;

const instructions = [
  "You are an assistant for the Hollobiz administrator interface.",
  "Reply in the language of the user's message unless asked otherwise.",
  "This integration only generates text. No knowledge database or tools are connected.",
  "Do not claim to have learned, saved, changed, or retrieved business data.",
].join("\n");

type Usage = { inputTokens: number; outputTokens: number; totalTokens: number };
type Failure = { ok: false; status: number; code: string };
type Success = { ok: true; text: string; model: string; usage: Usage | null; cost: ReturnType<typeof estimateOpenAIResponseCost> };

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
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

// Only call after verifying the central administrator session.
// The minimum role is a proposed knowledge classification, not a permission grant.
export async function generateAdminAssistantReply(
  preferences: AdminAssistantPreferences,
  message: string,
  signal: AbortSignal,
): Promise<Success | Failure> {
  const config = getClientOpenAIConfig(preferences.clientId);
  if (!config) return { ok: false, status: 503, code: "CLIENT_NOT_CONFIGURED" };
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: config.model,
        instructions,
        input: message,
        max_output_tokens: MAX_OUTPUT_TOKENS,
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
      return response.status === 429
        ? { ok: false, status: 429, code: "AI_RATE_LIMITED" }
        : { ok: false, status: 502, code: "AI_PROVIDER_ERROR" };
    }
    const data = record(await response.json());
    if (!data || data.status !== "completed" || !Array.isArray(data.output)) {
      return { ok: false, status: 502, code: "AI_INCOMPLETE_RESPONSE" };
    }
    const parts: string[] = [];
    for (const item of data.output) {
      const output = record(item);
      if (output?.type !== "message" || output.role !== "assistant" || !Array.isArray(output.content)) continue;
      for (const entry of output.content) {
        const part = record(entry);
        if (part?.type === "output_text" && typeof part.text === "string") parts.push(part.text);
        if (part?.type === "refusal" && typeof part.refusal === "string") parts.push(part.refusal);
      }
    }
    const text = parts.join("\n");
    if (!text.trim()) return { ok: false, status: 502, code: "AI_EMPTY_RESPONSE" };
    return {
      ok: true, text,
      model: typeof data.model === "string" ? data.model : config.model,
      usage: parseUsage(data.usage),
      cost: estimateOpenAIResponseCost(data.model, data.service_tier, data.usage),
    };
  } catch {
    if (timeout.aborted) return { ok: false, status: 504, code: "AI_TIMEOUT" };
    if (signal.aborted) return { ok: false, status: 408, code: "REQUEST_ABORTED" };
    return { ok: false, status: 502, code: "AI_PROVIDER_ERROR" };
  }
}

// Text-only, transient conversation context. Never accept system instructions,
// tools, response IDs, model overrides, or credentials from the browser.
export type AdminAssistantMessage = { role: "user" | "assistant"; text: string };
const MAX_HISTORY_MESSAGES = 20;
const MAX_HISTORY_LENGTH = 8000;

export function parseAdminAssistantMessages(value: unknown): AdminAssistantMessage[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_HISTORY_MESSAGES) return null;
  const messages: AdminAssistantMessage[] = [];
  let totalLength = 0;
  for (const entry of value) {
    const item = record(entry);
    if (!item || Object.keys(item).some(key => key !== "role" && key !== "text") ||
        (item.role !== "user" && item.role !== "assistant") ||
        typeof item.text !== "string" || !item.text.trim() ||
        item.text.length > (item.role === "user" ? ADMIN_ASSISTANT_MAX_MESSAGE_LENGTH : MAX_HISTORY_LENGTH)) return null;
    totalLength += item.text.length;
    if (totalLength > MAX_HISTORY_LENGTH) return null;
    messages.push({ role: item.role, text: item.text });
  }
  if (messages[0].role !== "user" || messages[messages.length - 1].role !== "user") return null;
  return messages;
}

const MAX_SSE_EVENT_LENGTH = 256 * 1024;
const STREAM_ERROR = "AI 답변을 완료하지 못했습니다. 다시 시도해 주세요.";

// Adapt OpenAI Responses SSE to the AI SDK UI message stream protocol.
// No reasoning contents, provider errors, or credentials are forwarded.
export async function streamAdminAssistantReply(
  preferences: AdminAssistantPreferences,
  messages: AdminAssistantMessage[],
  signal: AbortSignal,
): Promise<Failure | { ok: true; response: Response }> {
  const config = getClientOpenAIConfig(preferences.clientId);
  if (!config) return { ok: false, status: 503, code: "CLIENT_NOT_CONFIGURED" };
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const cancellation = new AbortController();
  const upstreamSignal = AbortSignal.any([signal, timeout, cancellation.signal]);
  try {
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
        input: messages.map(({ role, text }) => ({ role, content: text })),
        max_output_tokens: MAX_OUTPUT_TOKENS,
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
      return upstream.status === 429
        ? { ok: false, status: 429, code: "AI_RATE_LIMITED" }
        : { ok: false, status: 502, code: "AI_PROVIDER_ERROR" };
    }

    const reader = upstream.body.getReader();
    const encoder = new TextEncoder();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const textId = crypto.randomUUID();
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        let textStarted = false;
        let hasText = false;
        let completed = false;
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
        const handleEvent = (frame: string) => {
          const payload = frame.split(/\r?\n/)
            .filter(line => line.startsWith("data:"))
            .map(line => line.slice(5).replace(/^ /, ""))
            .join("\n");
          if (!payload) return;
          if (payload === "[DONE]") throw new Error("Incomplete provider stream");
          const event = record(JSON.parse(payload));
          if (!event) throw new Error("Invalid provider event");
          if (event.type === "response.output_text.delta" || event.type === "response.refusal.delta") {
            if (typeof event.delta !== "string") throw new Error("Invalid text delta");
            if (!event.delta) return;
            if (!textStarted) {
              emit({ type: "text-start", id: textId });
              textStarted = true;
            }
            if (event.delta.trim()) hasText = true;
            emit({ type: "text-delta", id: textId, delta: event.delta });
          } else if (event.type === "response.completed") {
            const result = record(event.response);
            if (result?.status !== "completed" || !hasText) throw new Error("Empty or incomplete response");
            closeText();
            emit({ type: "finish", finishReason: "stop", messageMetadata: {
              clientId: preferences.clientId,
              model: typeof result.model === "string" ? result.model : config.model,
              usage: parseUsage(result.usage),
              cost: estimateOpenAIResponseCost(result.model, result.service_tier, result.usage),
            } });
            completed = true;
          } else if (event.type === "error" || event.type === "response.failed" || event.type === "response.incomplete") {
            throw new Error("Provider response failed");
          }
        };
        const drain = () => {
          let boundary = /\r?\n\r?\n/.exec(buffer);
          while (boundary && !completed) {
            if (boundary.index > MAX_SSE_EVENT_LENGTH) throw new Error("Provider event too large");
            const frame = buffer.slice(0, boundary.index);
            buffer = buffer.slice(boundary.index + boundary[0].length);
            handleEvent(frame);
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
              drain();
              if (!completed && buffer.trim()) handleEvent(buffer);
              break;
            }
            buffer += decoder.decode(value, { stream: true });
            drain();
          }
          if (!completed && !cancelled) throw new Error("Incomplete provider stream");
        } catch {
          if (!cancelled) {
            closeText();
            emit({ type: "error", errorText: STREAM_ERROR });
          }
        } finally {
          if (!cancelled) {
            controller.enqueue(encoder.encode("data: [DONE]\n\n"));
            controller.close();
          }
          // Stop upstream consumption on termination or downstream cancellation.
          await reader.cancel().catch(() => undefined);
          reader.releaseLock();
        }
      },
      cancel() {
        cancelled = true;
        cancellation.abort();
        return reader.cancel().catch(() => undefined);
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
    if (timeout.aborted) return { ok: false, status: 504, code: "AI_TIMEOUT" };
    if (signal.aborted) return { ok: false, status: 408, code: "REQUEST_ABORTED" };
    return { ok: false, status: 502, code: "AI_PROVIDER_ERROR" };
  }
}
