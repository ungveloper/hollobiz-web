import "server-only";
import { createClientAuth, getClientAccessIdentity } from "@/app/_lib/client-supabase-auth";
import { withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { isBudgetClient } from "@/app/_lib/client-budget-input";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { validKnowledgeCursor } from "@/app/_lib/client-knowledge-reader";
import { changeWorkRequestStatus, createWorkRequest, listWorkRequests, readWorkRequest, resolveConversationWriter, sameConversationWriter, type ConversationWriter } from "@/app/_lib/client-conversation-writer";
import { parseWorkAction, type WorkAction, type WorkRole } from "@/app/_lib/work-request-contract";

type Who = { actor: string; email: string; role: WorkRole };
export type WorkReply = { status: number; body: Record<string, unknown> };
const fail = (status: number, code: string, extra: Record<string, unknown> = {}): WorkReply => ({ status, body: { ok: false, code, ...extra } });
const same = (a: Who, b: Who | null) => b !== null && a.actor === b.actor && a.email === b.email && a.role === b.role;

// STEP 09-1: customer work requests. Owner, admin and staff members only; public members and platform root cookies never reach
// the tenant. Identity comes from the live customer session, is checked before the runtime lock and again inside it, right
// before the tenant call. The tenant functions re-apply every rule (role, own request, CAS, idempotency).
export async function handleClientWorkRequest(input: unknown, signal: AbortSignal): Promise<WorkReply> {
  const request = parseWorkAction(input);
  if (!request) return fail(400, "INVALID_REQUEST");
  if (signal.aborted) return fail(408, "REQUEST_ABORTED");
  const auth = await createClientAuth(false).catch(() => null);
  if (!auth) return fail(503, "AUTH_NOT_CONFIGURED");
  const identity = async (): Promise<Who | null | "none"> => {
    const access = await getClientAccessIdentity(auth, false);
    if (!access) return "none";
    const role = access.memberships.find(m => m.clientId === request.clientId)?.role;
    const email = access.email.trim().toLowerCase();
    if (!validKnowledgeCursor(access.userId) || email.length < 3 || email.length > 254 || !(role === "owner" || role === "admin" || role === "staff")) return null;
    return { actor: access.userId, email, role };
  };
  try {
    const initial = await identity();
    if (initial === "none") return fail(401, "UNAUTHORIZED");
    if (!initial) return fail(403, "ACCESS_DENIED");
    if (signal.aborted) return fail(408, "REQUEST_ABORTED");
    return await withRuntimeLock<WorkReply>(request.clientId, async sql => {
      if (signal.aborted) return fail(408, "REQUEST_ABORTED");
      const writer = resolveConversationWriter(request.clientId);
      if (!writer || writer.id !== request.clientId) return fail(409, "CLIENT_NOT_READY");
      // Same configuration gate as customer answers: active client, completed installation checks, and for new clients the
      // verified connection binding of exactly this writer's project.
      let project: string | null = null, model: string | null = null, fingerprint: string | null = null;
      if (!isBudgetClient(request.clientId)) {
        const runtime = resolveNewClientRuntime(request.clientId);
        fingerprint = runtime ? runtimeFingerprint(runtime) : null;
        if (!runtime || !fingerprint || runtime.id !== writer.id || runtime.project !== writer.project || runtime.host !== writer.host || runtime.ca !== writer.ca) return fail(409, "CLIENT_NOT_READY");
        project = runtime.project; model = runtime.model;
      }
      const rows = await sql<{ allowed: boolean }[]>`select platform.authorize_client_knowledge_config_v1(${request.clientId},${project}::text,${model}::text,${fingerprint}::text) as allowed`;
      if (rows.length !== 1 || rows[0].allowed !== true) return fail(409, "CLIENT_NOT_READY");
      const live = await identity();
      if (live === "none") return fail(401, "UNAUTHORIZED");
      if (!same(initial, live)) return fail(403, "ACCESS_DENIED");
      if (signal.aborted) return fail(408, "REQUEST_ABORTED");
      if (!sameConversationWriter(writer, resolveConversationWriter(request.clientId))) return fail(409, "CLIENT_NOT_READY");
      return await run(writer, request, initial, signal);
    });
  } catch {
    return signal.aborted ? fail(408, "REQUEST_ABORTED") : fail(503, "WORK_UNAVAILABLE");
  }
}

async function run(writer: ConversationWriter, request: WorkAction, who: Who, signal: AbortSignal): Promise<WorkReply> {
  const base = { ok: true, clientId: request.clientId, role: who.role };
  switch (request.action) {
    case "list": {
      const page = await listWorkRequests(writer, request, who, signal);
      return { status: 200, body: { ...base, ...page } };
    }
    case "detail": {
      const r = await readWorkRequest(writer, request, who, signal);
      if (r.status === "not_found") return fail(404, "WORK_NOT_FOUND");
      if (r.status === "too_large") return fail(413, "WORK_TOO_LARGE");
      return { status: 200, body: { ...base, request: r.detail } };
    }
    case "create": {
      const r = await createWorkRequest(writer, request, who, signal);
      if (r.status === "limit") return fail(409, "WORK_LIMIT");
      return { status: 200, body: { ...base, result: r.result, id: r.id } };
    }
    case "status": {
      const r = await changeWorkRequestStatus(writer, request, who, signal);
      if (r.status === "not_found") return fail(404, "WORK_NOT_FOUND");
      if (r.status === "not_allowed") return fail(403, "WORK_NOT_ALLOWED");
      if (r.status === "stale") return fail(409, "WORK_STALE", { currentStatus: r.currentStatus });
      return { status: 200, body: { ...base, id: request.id, result: r.result, newStatus: r.newStatus, version: r.version } };
    }
  }
}
