import { NextResponse, connection } from "next/server";
import { getClientAuthConfig } from "@/app/_lib/client-auth-config";
import { createClientAuth, getClientAccess } from "@/app/_lib/client-supabase-auth";
import { parseUserAction, parseUserRegistrations } from "@/app/_lib/client-user-registration";
const reply = (data: object, status: number) => NextResponse.json(data,{status,headers:{"Cache-Control":"private, no-store"}});
const deny = (code: string, status: number) => reply({ok:false,code},status);
const max = 8192;
async function readBody(request: Request) {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json") || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let size = 0, text = "";
  try {
    while (true) {
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > max) { await reader.cancel(); return null; }
      text += decoder.decode(value,{stream:true});
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch { return null; } finally { reader.releaseLock(); }
}
export async function POST(request: Request) {
  await connection();
  const config = getClientAuthConfig();
  if (!config) return deny("AUTH_NOT_CONFIGURED",503);
  if (request.headers.get("origin") !== config.origin) return deny("FORBIDDEN_ORIGIN",403);
  try {
    const auth = await createClientAuth(true);
    if (!auth) return deny("AUTH_NOT_CONFIGURED",503);
    const access = await getClientAccess(auth);
    if (!access) return deny("UNAUTHORIZED",401);
    const input = parseUserAction(await readBody(request));
    if (!input) return deny("INVALID_REQUEST",400);
    if (!access.memberships.some(m => m.clientId === input.clientId && m.role === "owner")) return deny("ACCESS_DENIED",403);
    // RPC independently derives identity and rechecks ownership under the tenant runtime lock.
    const result = await auth.rpc("hollobiz_client_user_registrations_v1",{
      p_action:input.action,p_client_id:input.clientId,p_email:input.action==="create"?input.email:null,
      p_role:input.action!=="list"?input.role:null,p_id:input.action==="update"?input.id:null,
      p_status:input.action==="update"?input.status:null,p_version:input.action==="update"?input.version:null,
    });
    if (result.error) return deny("REQUEST_FAILED",503);
    if (result.data?.ok === false) {
      switch(result.data.code) {
        case "UNAUTHORIZED": return deny("UNAUTHORIZED",401);
        case "ACCESS_DENIED": return deny("ACCESS_DENIED",403);
        case "INVALID_REQUEST": return deny("INVALID_REQUEST",400);
        case "PLATFORM_ADMIN_PROTECTED": return deny("PLATFORM_ADMIN_PROTECTED",409);
        case "REGISTRATION_EXISTS": return deny("REGISTRATION_EXISTS",409);
        case "STALE_REGISTRATION": return deny("STALE_REGISTRATION",409);
        default: return deny("REQUEST_FAILED",503);
      }
    }
    const registrations = parseUserRegistrations(result.data,input.clientId);
    return registrations ? reply({ok:true,clientId:input.clientId,registrations},200) : deny("REQUEST_FAILED",503);
  } catch { return deny("REQUEST_FAILED",503); }
}
