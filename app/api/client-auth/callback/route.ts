import { createClientAuth, getClientAccess } from "@/app/_lib/client-supabase-auth";
import { getClientAuthConfig } from "@/app/_lib/client-auth-config";
import { connection, NextResponse, type NextRequest } from "next/server";
export async function GET(request: NextRequest) {
  await connection();
  const config = getClientAuthConfig();
  if (!config) return NextResponse.json({ error: "AUTH_NOT_CONFIGURED" }, { status: 503, headers: { "Cache-Control": "private, no-store" } });
  const origin = config.origin;
  function finish(error?: string) {
    const url = new URL("/client", origin);
    if (error) url.searchParams.set("error", error);
    const response = NextResponse.redirect(url, 303);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }
  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  if (!code || params.has("error")) return finish("AccessDenied");
  const client = await createClientAuth(true);
  if (!client) return finish("Configuration");
  const { error } = await client.auth.exchangeCodeForSession(code);
  if (error) return finish("OAuthCallback");
  try {
    if (await getClientAccess(client, true)) return finish();
  } catch {
    // Do not expose Auth/DB errors or retry a membership write.
  }
  await client.auth.signOut({ scope: "local" });
  return finish("AccessDenied");
}
