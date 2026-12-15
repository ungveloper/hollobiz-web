import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { parseRegistryAction } from "@/app/_lib/client-registry-validation";
import { INSTALL_TEMPLATE, INSTALL_TEMPLATE_ID } from "@/app/_lib/client-install-template";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
const fail = (status: number, code: string) => Response.json({ ok: false, code }, { status, headers });
async function readBody(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json" || !request.body) return null;
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > 4096)) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0, text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4096) { void reader.cancel().catch(() => undefined); return null; }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; } finally { reader.releaseLock(); }
}

export async function POST(request: Request) {
  try {
    const config = getSupabaseAuthConfig();
    if (!config) return fail(503, "AUTH_NOT_CONFIGURED");
    if (request.headers.get("origin") !== config.origin) return fail(403, "INVALID_ORIGIN");
    const auth = await createAdminSupabaseClient(true);
    if (!auth) return fail(503, "AUTH_NOT_CONFIGURED");
    if (!(await getAdminSession(auth))) return fail(401, "UNAUTHORIZED");
    const input = parseRegistryAction(await readBody(request));
    if (!input) return fail(400, "INVALID_REQUEST");
    const { data, error } = await auth.rpc("hollobiz_client_registry_v1", {
      p_action: input.action,
      p_client_id: input.action === "list" ? null : input.clientId,
      p_display_name: input.action === "create" ? input.displayName : null,
    });
    if (error || !data || typeof data !== "object" || Array.isArray(data)) return fail(503, "REGISTRY_UNAVAILABLE");
    if (data.ok !== true) {
      switch (data.code) {
        case "UNAUTHORIZED": return fail(403, "UNAUTHORIZED");
        case "INVALID_REQUEST": return fail(400, "INVALID_REQUEST");
        case "CLIENT_EXISTS": return fail(409, "CLIENT_EXISTS");
        case "NOT_DRAFT": return fail(409, "NOT_DRAFT");
        default: return fail(503, "REGISTRY_UNAVAILABLE");
      }
    }
    if (input.action === "install") {
      // SQL comes exclusively from the committed template and a validated ASCII identifier.
      return Response.json({ ok: true, sql: INSTALL_TEMPLATE.replaceAll(INSTALL_TEMPLATE_ID, input.clientId) }, { headers });
    }
    if (!Array.isArray(data.clients)) return fail(503, "REGISTRY_UNAVAILABLE");
    return Response.json({ ok: true, clients: data.clients }, { headers });
  } catch { return fail(503, "REGISTRY_UNAVAILABLE"); }
}
