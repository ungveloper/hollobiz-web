import {
  getSupabaseAuthConfig,
  SUPABASE_AUTH_COOKIE,
  supabaseAuthCookieOptions,
} from "@/app/_lib/supabase-auth-config";
import { CLIENT_AUTH_COOKIE, clientAuthCookieOptions } from "@/app/_lib/client-auth-config";
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const config = getSupabaseAuthConfig();
  const customerPath = request.nextUrl.pathname === "/client" || request.nextUrl.pathname.startsWith("/client/");
  const cookieName = customerPath ? CLIENT_AUTH_COOKIE : SUPABASE_AUTH_COOKIE;
  const hasSessionCookie = request.cookies.getAll().some(({ name }) =>
    name === cookieName || name.startsWith(`${cookieName}.`),
  );

  if (config && hasSessionCookie) {
    const supabase = createServerClient(config.url, config.key, {
      cookieOptions: customerPath ? clientAuthCookieOptions(config.origin) : supabaseAuthCookieOptions(config.origin),
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(values) {
          for (const { name, value } of values) request.cookies.set(name, value);
          response = NextResponse.next({ request });
          for (const { name, value, options } of values) {
            response.cookies.set(name, value, options);
          }
        },
      },
    });
    // Refresh only; actual authorization is checked independently in getAdminSession() or getClientAccess().
    await supabase.auth.getClaims();
  }

  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: ["/admin/:path*", "/api/auth/session", "/client/:path*"],
};
