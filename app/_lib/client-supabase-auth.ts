import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { CLIENT_AUTH_CALLBACK, clientAuthCookieOptions, getClientAuthConfig } from "@/app/_lib/client-auth-config";
import { parseClientAccess } from "@/app/_lib/client-auth-access";

export async function createClientAuth(writable = false) {
  const config = getClientAuthConfig();
  if (!config) return null;
  const store = await cookies();
  return createServerClient(config.url, config.key, {
    cookieOptions: clientAuthCookieOptions(config.origin),
    cookies: {
      getAll: () => store.getAll(),
      setAll(values) {
        if (!writable) return;
        for (const { name, value, options } of values) store.set(name, value, options);
      },
    },
  });
}
export async function getClientAccessIdentity(client?: NonNullable<Awaited<ReturnType<typeof createClientAuth>>>, claim = false) {
  const config = getClientAuthConfig();
  const supabase = client ?? await createClientAuth();
  if (!config || !supabase) return null;
  const { data, error } = await supabase.auth.getUser();
  const user = data.user;
  if (error || !user || typeof user.id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(user.id) || user.is_anonymous || !user.email_confirmed_at || !user.email || user.email.trim().toLowerCase() === config.email || user.app_metadata.provider !== "google") return null;
  const result = await supabase.rpc("hollobiz_client_access_v1", { p_claim: claim });
  const memberships = result.error ? null : parseClientAccess(result.data);
  return memberships ? { userId: user.id, email: user.email, memberships } : null;
}
// Preserve the existing page, callback and user-management response shape.
export async function getClientAccess(client?: NonNullable<Awaited<ReturnType<typeof createClientAuth>>>, claim = false) {
  const access = await getClientAccessIdentity(client, claim);
  return access ? { email: access.email, memberships: access.memberships } : null;
}
export async function startClientLogin() {
  const config = getClientAuthConfig();
  const client = await createClientAuth(true);
  if (!config || !client) return null;
  const { data, error } = await client.auth.signInWithOAuth({ provider: "google", options: { redirectTo: config.origin + CLIENT_AUTH_CALLBACK, queryParams: { prompt: "select_account" }, skipBrowserRedirect: true } });
  return error ? null : data.url;
}
export async function endClientSession() {
  const client = await createClientAuth(true);
  if (!client) return false;
  const { error } = await client.auth.signOut({ scope: "local" });
  return !error;
}
