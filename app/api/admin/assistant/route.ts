import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { parseAdminAssistantPreferences } from "@/app/_lib/admin-assistant-preferences";
import { ADMIN_ASSISTANT_MAX_MESSAGE_LENGTH, generateAdminAssistantReply, parseAdminAssistantMessages, streamAdminAssistantReply } from "@/app/_lib/admin-assistant-openai";

const MAX_BODY_BYTES = 32 * 1024;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function fail(status: number, code: string) {
  return Response.json({ ok: false, code }, { status, headers });
}

async function readBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false; status: number }> {
  const declared = request.headers.get("content-length");
  if (declared !== null && Number(declared) > MAX_BODY_BYTES) return { ok: false, status: 413 };
  if (!request.body) return { ok: false, status: 400 };
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, status: 400 };
  } finally {
    reader.releaseLock();
  }
}

export async function POST(request: Request) {
  try {
    const config = getSupabaseAuthConfig();
    if (!config) return fail(503, "AUTH_NOT_CONFIGURED");
    if (request.headers.get("origin") !== config.origin) return fail(403, "INVALID_ORIGIN");
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
      return fail(415, "UNSUPPORTED_CONTENT_TYPE");
    }
    const client = await createAdminSupabaseClient(true);
    if (!client) return fail(503, "AUTH_NOT_CONFIGURED");
    const session = await getAdminSession(client);
    if (!session) return fail(401, "UNAUTHORIZED");

    const body = await readBody(request);
    if (!body.ok) return fail(body.status, body.status === 413 ? "BODY_TOO_LARGE" : "INVALID_JSON");
    if (!body.value || typeof body.value !== "object" || Array.isArray(body.value)) return fail(400, "INVALID_REQUEST");
    const value = body.value as Record<string, unknown>;
    if (Object.keys(value).some(key => !["clientId", "minimumRole", "message", "messages", "conversationToken"].includes(key))) {
      return fail(400, "INVALID_REQUEST");
    }
    const preferences = parseAdminAssistantPreferences(value, true);
    if (!preferences) return fail(400, "INVALID_REQUEST");
    if ("conversationToken" in value && (typeof value.conversationToken !== "string" || !/^[0-9a-f-]{36}\.[a-f0-9]{64}$/.test(value.conversationToken))) return fail(400,"INVALID_CONVERSATION");
    const conversation = { token:value.conversationToken, verifyRoot:async()=> (await getAdminSession(client))?.user.id === session.user.id };
    // Streaming mode uses validated transient history; the existing JSON probe is retained.
    if ("messages" in value) {
      if ("message" in value) return fail(400, "INVALID_REQUEST");
      const messages = parseAdminAssistantMessages(value.messages);
      if (!messages) return fail(400, "INVALID_REQUEST");
      const result = await streamAdminAssistantReply(preferences, messages, request.signal, session.user.id, conversation);
      return result.ok ? result.response : fail(result.status, result.code);
    }
    if (typeof value.message !== "string" ||
        !value.message.trim() || value.message.length > ADMIN_ASSISTANT_MAX_MESSAGE_LENGTH) {
      return fail(400, "INVALID_REQUEST");
    }
    // Only the verified platform administrator can access this development endpoint.
    // The billing ledger is server-selected; minimumRole never grants authorization.
    const result = await generateAdminAssistantReply(preferences, value.message.trim(), request.signal, session.user.id, conversation);
    if (!result.ok) return fail(result.status, result.code);
    return Response.json({
      ok: true, clientId: preferences.clientId, minimumRole: preferences.minimumRole,
      billingRequestId: result.billingRequestId, text: result.text, model: result.model, usage: result.usage, cost: result.cost, persistence: result.persistence,
    }, { headers });
  } catch {
    return fail(503, "SERVICE_UNAVAILABLE");
  }
}
