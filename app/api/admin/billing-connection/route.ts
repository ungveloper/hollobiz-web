import { createAdminSupabaseClient, getAdminSession } from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { verifyClientBillingDb } from "@/app/_lib/verify-client-billing-db";

const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };

function fail(status: number, code: string) {
  return Response.json({ ok: false, code }, { status, headers });
}

// A bodyless HTTP POST may arrive as an empty ReadableStream. Check bytes,
// not the presence of a stream; never accumulate or parse an arbitrary payload.
async function hasEmptyBody(request: Request): Promise<boolean> {
  const length = request.headers.get("content-length");
  if (length !== null && length !== "0") return false;
  if (request.body === null) return true;
  const reader = request.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) return true;
      if (value.byteLength > 0) {
        void reader.cancel().catch(() => undefined);
        return false;
      }
    }
  } catch {
    return false;
  } finally {
    reader.releaseLock();
  }
}

// Development verification only; central administrator, same origin, no arbitrary inputs.
export async function POST(request: Request) {
  try {
    const config = getSupabaseAuthConfig();
    if (!config) return fail(503, "AUTH_NOT_CONFIGURED");
    if (config.origin !== "http://localhost:3000") return fail(403, "LOCAL_VERIFICATION_ONLY");
    if (request.headers.get("origin") !== config.origin) return fail(403, "INVALID_ORIGIN");
    const auth = await createAdminSupabaseClient(true);
    if (!auth) return fail(503, "AUTH_NOT_CONFIGURED");
    if (!(await getAdminSession(auth))) return fail(401, "UNAUTHORIZED");
    if (!(await hasEmptyBody(request))) return fail(400, "UNEXPECTED_BODY");
    const results = await Promise.all([
      verifyClientBillingDb("hollobiz"),
      verifyClientBillingDb("cheongmaek"),
    ]);
    const ok = results.every(result => result.ok);
    return Response.json({ ok, results }, { status: ok ? 200 : 503, headers });
  } catch {
    return fail(503, "SERVICE_UNAVAILABLE");
  }
}
