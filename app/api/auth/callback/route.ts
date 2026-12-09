import {
  createAdminSupabaseClient,
  getAdminSession,
} from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { connection, NextResponse, type NextRequest } from "next/server";

export async function GET(request: NextRequest) {
  await connection();
  const config = getSupabaseAuthConfig();
  if (!config) {
    return NextResponse.json({ error: "AUTH_NOT_CONFIGURED" }, {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    });
  }

  const origin = config.origin;
  function finish(error?: string) {
    const url = new URL("/admin", origin);
    if (error) url.searchParams.set("error", error);
    const response = NextResponse.redirect(url, 303);
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("Referrer-Policy", "no-referrer");
    return response;
  }

  const params = request.nextUrl.searchParams;
  const code = params.get("code");
  if (!code || params.has("error")) {
    const denied = params.get("error") === "access_denied" ||
      (params.get("error_description") ?? "").includes("Account registration is not permitted.");
    return finish(denied ? "AccessDenied" : "OAuthCallback");
  }

  const supabase = await createAdminSupabaseClient(true);
  if (!supabase) return finish("Configuration");

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) return finish("OAuthCallback");

  if (!(await getAdminSession(supabase))) {
    await supabase.auth.signOut({ scope: "local" });
    return finish("AccessDenied");
  }

  return finish();
}
