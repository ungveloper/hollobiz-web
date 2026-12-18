import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { generateClientApiKey, parseApiKeyAction, parseApiKeySnapshot } from "@/app/_lib/client-api-key";

// STEP 07-1: platform root only. The plaintext key exists only in this response (issue) and is never logged.
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const fail = (status: number, code: string) => Response.json({ ok:false, code }, { status, headers });
async function readBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" || !request.body) return null;
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 4096)) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal:true });
  let bytes=0, text="";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) { void reader.cancel().catch(() => undefined); return null; }
      text += decoder.decode(value, { stream:true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}
export async function POST(request: Request) {
  try {
    const config = getSupabaseAuthConfig();
    if (!config) return fail(503,"AUTH_NOT_CONFIGURED");
    if (request.headers.get("origin") !== config.origin) return fail(403,"INVALID_ORIGIN");
    const auth = await createAdminSupabaseClient(true);
    if (!auth) return fail(503,"AUTH_NOT_CONFIGURED");
    const session = await getAdminSession(auth);
    if (!session) return fail(401,"UNAUTHORIZED");
    const input = parseApiKeyAction(await readBody(request));
    if (!input) return fail(400,"INVALID_REQUEST");
    const generated = input.action === "issue" ? generateClientApiKey() : null;
    const { data, error } = await auth.rpc("hollobiz_client_api_keys_v1", {
      p_action:input.action,
      p_client_id:input.action === "revoke" ? null : input.clientId,
      p_label:input.action === "issue" ? input.label : null,
      p_id:generated?.id ?? (input.action === "revoke" ? input.id : null),
      p_secret_sha256:generated?.sha256 ?? null,
      p_version:input.action === "revoke" ? input.expectedVersion : null,
    });
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return fail(503,"API_KEY_REGISTRY_UNAVAILABLE");
    if (data.ok !== true) {
      switch(data.code) {
        case "UNAUTHORIZED": return fail(403,"UNAUTHORIZED");
        case "INVALID_REQUEST": return fail(400,"INVALID_REQUEST");
        case "CLIENT_NOT_FOUND": return fail(404,"CLIENT_NOT_FOUND");
        case "CLIENT_NOT_READY": case "KEY_LIMIT": case "KEY_CONFLICT": case "STALE_KEY": return fail(409,data.code);
        default: return fail(503,"API_KEY_REGISTRY_UNAVAILABLE");
      }
    }
    const snapshot = parseApiKeySnapshot(data, input.action === "revoke" ? undefined : input.clientId);
    if (!snapshot || snapshot.rootEmail !== session.user.email.trim().toLowerCase()) return fail(503,"API_KEY_REGISTRY_UNAVAILABLE");
    const issued = generated && snapshot.keys.some(k => k.id === generated.id && k.status === "active") ? { id:generated.id, key:generated.key } : null;
    // A committed issue whose new row is missing from the snapshot is reported as uncertain, without the key.
    if (generated && !issued) return fail(503,"API_KEY_REGISTRY_UNAVAILABLE");
    return Response.json({ ok:true, clientId:snapshot.clientId, keys:snapshot.keys, ...(issued ? { issued } : {}) }, { headers });
  } catch { return fail(503,"API_KEY_REGISTRY_UNAVAILABLE"); }
}
