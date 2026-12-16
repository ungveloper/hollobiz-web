import "server-only";
import { getSupabaseAuthConfig, supabaseAuthCookieOptions } from "@/app/_lib/supabase-auth-config";
export const CLIENT_AUTH_COOKIE = "hollobiz-client-auth";
export const CLIENT_AUTH_CALLBACK = "/api/client-auth/callback";
export const getClientAuthConfig = getSupabaseAuthConfig;
export function clientAuthCookieOptions(origin: string) {
  return { ...supabaseAuthCookieOptions(origin), name: CLIENT_AUTH_COOKIE };
}
