import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { parseRegistrationAction, parseRegistrationSnapshot } from "@/app/_lib/client-admin-registration";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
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
    const input = parseRegistrationAction(await readBody(request));
    if (!input) return fail(400,"INVALID_REQUEST");
    if (input.action === "create" && input.email === session.user.email.trim().toLowerCase()) return fail(409,"PLATFORM_ADMIN_PROTECTED");
    const { data, error } = await auth.rpc("hollobiz_client_admin_registrations_v1", {
      p_action:input.action,
      p_client_id:input.action === "create" ? input.clientId : null,
      p_email:input.action === "create" ? input.email : null,
      p_role:input.action === "list" ? null : input.role,
      p_id:input.action === "update" ? input.id : null,
      p_status:input.action === "update" ? input.status : null,
      p_version:input.action === "update" ? input.expectedVersion : null,
    });
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return fail(503,"ADMIN_REGISTRY_UNAVAILABLE");
    if (data.ok !== true) {
      switch(data.code) {
        case "UNAUTHORIZED": return fail(403,"UNAUTHORIZED");
        case "INVALID_REQUEST": return fail(400,"INVALID_REQUEST");
        case "REGISTRATION_EXISTS": case "CLIENT_NOT_READY": case "STALE_REGISTRATION": case "PLATFORM_ADMIN_PROTECTED": return fail(409,data.code);
        default:return fail(503,"ADMIN_REGISTRY_UNAVAILABLE");
      }
    }
    const snapshot = parseRegistrationSnapshot(data);
    if (!snapshot || snapshot.rootEmail !== session.user.email.trim().toLowerCase()) return fail(503,"ADMIN_REGISTRY_UNAVAILABLE");
    return Response.json({ ok:true, ...snapshot }, { headers });
  } catch { return fail(503,"ADMIN_REGISTRY_UNAVAILABLE"); }
}
