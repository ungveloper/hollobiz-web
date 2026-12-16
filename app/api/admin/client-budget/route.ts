import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { resolveNewClientRuntime } from "@/app/_lib/new-client-runtime";
import { authorizeNewClientBudget } from "@/app/_lib/new-client-binding";
import { readAdminBillingUsage } from "@/app/_lib/admin-billing-usage";
import { isBudgetClient, parseBudgetAction } from "@/app/_lib/client-budget-input";
import { manageBudget } from "@/app/_lib/admin-budget-management";
import { getClientOpenAIConfig, getClientSupabaseConfig } from "@/app/_lib/client-infrastructure";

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
    if (config.origin !== "http://localhost:3000" || request.headers.get("origin") !== config.origin) return fail(403, "INVALID_ORIGIN");
    const auth = await createAdminSupabaseClient(true);
    if (!auth) return fail(503, "AUTH_NOT_CONFIGURED");
    const session = await getAdminSession(auth);
    if (!session) return fail(401, "UNAUTHORIZED");
    const input = parseBudgetAction(await readBody(request));
    if (!input) return fail(400, "INVALID_REQUEST");
    // The central RPC independently verifies the active platform administrator.
    const {data,error} = await auth.rpc("hollobiz_client_registry_v1",{p_action:"list",p_client_id:null,p_display_name:null});
    if (error || !data || typeof data!=="object") return fail(503,"REGISTRY_UNAVAILABLE");
    if (data.ok!==true) return fail(403,"UNAUTHORIZED");
    if (!Array.isArray(data.clients)) return fail(503,"REGISTRY_UNAVAILABLE");
    const legacyId = isBudgetClient(input.clientId) ? input.clientId : null;
    const statuses = legacyId ? ["provisioning","active"] : ["draft","provisioning","active"];
    if (!data.clients.some((c: {id?:string;status?:string})=>c.id===input.clientId && statuses.includes(c.status??""))) return fail(409,"CLIENT_NOT_READY");
    const runtime = legacyId ? undefined : resolveNewClientRuntime(input.clientId);
    if (!legacyId) {
      if (!runtime || !await authorizeNewClientBudget(runtime,session.user.id)) return fail(409,"CONNECTION_REVERIFY_REQUIRED");
      const current = await getAdminSession(auth);
      if (!current || current.user.id!==session.user.id) return fail(401,"UNAUTHORIZED");
    }
    const result = await manageBudget(input,session.user.id,runtime??undefined);
    if (result.code!=="OK") return fail(409,result.code);
    const ai = legacyId ? getClientOpenAIConfig(legacyId) : runtime, db = legacyId ? getClientSupabaseConfig(legacyId) : runtime;
    // A usage failure does not obscure a committed budget write; no retries.
    const usage = input.action==="verify" ? null : await readAdminBillingUsage(input.clientId,runtime??undefined);
    return Response.json({ok:true,...result,usage:usage?.ok ? usage : null,configuration:{model:ai?.model??null,openaiConfigured:!!ai,supabaseConfigured:!!db}},{headers});
  } catch { return fail(503,"BUDGET_OPERATION_FAILED"); }
}
