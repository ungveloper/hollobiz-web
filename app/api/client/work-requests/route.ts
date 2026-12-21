import { connection } from "next/server";
import { getClientAuthConfig } from "@/app/_lib/client-auth-config";
import { handleClientWorkRequest } from "@/app/_lib/client-work-requests";

const MAX_BODY_BYTES = 16 * 1024;
const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" };
const reply = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers });
const fail = (status: number, code: string) => reply(status, { ok: false, code });
async function readBody(request: Request): Promise<unknown | "too_large"> {
  const length = request.headers.get("content-length");
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) return "too_large";
  if (!request.body) return null;
  const reader = request.body.getReader(), decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0, text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) { await reader.cancel().catch(() => undefined); return "too_large"; }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch { await reader.cancel().catch(() => undefined); return null; } finally { reader.releaseLock(); }
}
// STEP 09-1: same-origin POST by a signed-in customer member. Actor, e-mail and role come from the session, never the body.
export async function POST(request: Request) {
  await connection();
  try {
    const config = getClientAuthConfig();
    if (!config) return fail(503, "AUTH_NOT_CONFIGURED");
    if (request.headers.get("origin") !== config.origin) return fail(403, "FORBIDDEN_ORIGIN");
    if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return fail(415, "UNSUPPORTED_CONTENT_TYPE");
    if (new URL(request.url).search) return fail(400, "INVALID_REQUEST");
    const body = await readBody(request);
    if (body === "too_large") return fail(413, "REQUEST_TOO_LARGE");
    if (body === null) return fail(400, "INVALID_REQUEST");
    const result = await handleClientWorkRequest(body, request.signal);
    return reply(result.status, result.body);
  } catch { return fail(503, "WORK_UNAVAILABLE"); }
}
