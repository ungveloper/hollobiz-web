import "server-only";
import { createInstallationSyncConnection } from "@/app/_lib/client-install-sync-connection";
import { withRuntimeLock } from "@/app/_lib/admin-client-runtime-state";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { runtimeFingerprint } from "@/app/_lib/new-client-binding";
import { parseClientApiKey } from "@/app/_lib/client-api-key";
import { readApprovedKnowledge, resolveKnowledgeReader, validKnowledgeClientId, validKnowledgeCursor, type ApprovedKnowledge } from "@/app/_lib/client-knowledge-reader";

// STEP 07-2: external public knowledge read. The client is derived ONLY from the API key; the role is
// always "public". No AI provider call, no billing, no conversation or learning writes.
export type ExternalKnowledgeResult =
  | { ok:true; clientId:string; entries:ApprovedKnowledge[]; nextCursor:string|null }
  | { ok:false; status:400|401|429|503; code:"INVALID_REQUEST"|"INVALID_API_KEY"|"RATE_LIMITED"|"KNOWLEDGE_UNAVAILABLE"; retryAfter?:number };
const denied = { ok:false, status:401, code:"INVALID_API_KEY" } as const;
const unavailable = { ok:false, status:503, code:"KNOWLEDGE_UNAVAILABLE" } as const;

export function parseBearer(header: string | null) {
  if (header === null || header.length > 200) return null;
  const m = /^Bearer ([^\s]+)$/.exec(header);
  return m ? parseClientApiKey(m[1]) : null;
}
export function parseExternalQuery(url: URL): { after:string|null; limit:number } | null {
  const keys = [...url.searchParams.keys()];
  if (keys.some(k => k !== "cursor" && k !== "limit") || url.searchParams.getAll("cursor").length > 1 || url.searchParams.getAll("limit").length > 1) return null;
  const cursor = url.searchParams.get("cursor"), rawLimit = url.searchParams.get("limit");
  if (cursor !== null && !validKnowledgeCursor(cursor)) return null;
  if (rawLimit !== null && !/^[1-9][0-9]?$/.test(rawLimit)) return null;
  const limit = rawLimit === null ? 20 : Number(rawLimit);
  if (limit > 50) return null;
  return { after:cursor, limit };
}

// Read-only pre-resolution picks which tenant runtime lock to take; admission is re-checked under it.
async function resolveKeyClient(key: { id:string; sha256:string }) {
  const db = createInstallationSyncConnection();
  try {
    const [row] = await db<{ client_id:string|null }[]>`select platform.resolve_client_api_key_v1(${key.id},${key.sha256}) as client_id`;
    return validKnowledgeClientId(row?.client_id) ? row.client_id : null;
  } finally { await db.end({ timeout:0 }).catch(() => undefined); }
}

export async function readExternalPublicKnowledge(authorization: string | null, query: { after:string|null; limit:number }): Promise<ExternalKnowledgeResult> {
  const key = parseBearer(authorization);
  if (!key) return denied;
  try {
    const id = await resolveKeyClient(key);
    if (!id) return denied;
    return await withRuntimeLock<ExternalKnowledgeResult>(id, async sql => {
      // Same key re-checked, counted and bound to the same client under the tenant runtime lock.
      const [admitted] = await sql<{ result:unknown }[]>`select platform.admit_client_api_key_v1(${key.id},${key.sha256}) as result`;
      const r = admitted?.result as Record<string, unknown> | undefined;
      if (r?.ok === false && r.code === "RATE_LIMITED") {
        const retryAfter = typeof r.retryAfter === "number" && Number.isInteger(r.retryAfter) && r.retryAfter >= 1 && r.retryAfter <= 60 ? r.retryAfter : 60;
        return { ok:false, status:429, code:"RATE_LIMITED", retryAfter };
      }
      if (r?.ok !== true || r.clientId !== id) return denied;
      const reader = resolveKnowledgeReader(id);
      if (!reader) return unavailable;
      const legacy = id === "hollobiz" || id === "cheongmaek";
      const runtime = legacy ? null : resolveNewClientRuntime(id);
      const fingerprint = runtime ? runtimeFingerprint(runtime) : null;
      if (!legacy && (!runtime || !fingerprint || runtime.project !== reader.project || runtime.host !== reader.host || runtime.ca !== reader.ca)) return unavailable;
      const [bound] = await sql<{ allowed:boolean }[]>`select platform.authorize_client_knowledge_config_v1(${id},${legacy ? null : reader.project},${runtime?.model ?? null},${fingerprint}) as allowed`;
      if (bound?.allowed !== true) return unavailable;
      const entries = await readApprovedKnowledge(reader, "public", query.after, query.limit);
      // No result is released if the central commit fails or is uncertain.
      return { ok:true, clientId:id, entries, nextCursor:entries.length === query.limit ? entries[entries.length - 1].entryId : null };
    });
  } catch { return unavailable; }
}
