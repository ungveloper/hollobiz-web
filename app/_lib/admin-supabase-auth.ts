import "server-only";

import {
  getSupabaseAuthConfig,
  supabaseAuthCookieOptions,
} from "@/app/_lib/supabase-auth-config";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

export async function createAdminSupabaseClient(writable = false) {
  const config = getSupabaseAuthConfig();
  if (!config) return null;

  const store = await cookies();
  return createServerClient(config.url, config.key, {
    cookieOptions: supabaseAuthCookieOptions(config.origin),
    cookies: {
      getAll() {
        return store.getAll();
      },
      setAll(values) {
        // Server Components cannot persist refreshes; Proxy handles them.
        if (!writable) return;
        for (const { name, value, options } of values) {
          store.set(name, value, options);
        }
      },
    },
  });
}

type AdminSupabaseClient = NonNullable<
  Awaited<ReturnType<typeof createAdminSupabaseClient>>
>;

// Only accept HTTPS Google-hosted profile images. Never use these values for authorization.
function getGoogleProfileImage(candidates: unknown[]): string | null {
  for (const candidate of candidates) {
    if (typeof candidate !== "string" || !candidate.trim()) continue;
    try {
      const url = new URL(candidate.trim());
      if (
        url.protocol === "https:" &&
        !url.username && !url.password && !url.port &&
        (url.hostname === "googleusercontent.com" ||
          url.hostname.endsWith(".googleusercontent.com"))
      ) {
        return url.href;
      }
    } catch {
      // Try the next profile image field.
    }
  }
  return null;
}

// Authorization is independent of the legacy Auth.js session.
// Never grant access from getSession() or user-editable metadata.
export async function getAdminSession(client?: AdminSupabaseClient) {
  const config = getSupabaseAuthConfig();
  if (!config) return null;
  const supabase = client ?? (await createAdminSupabaseClient());
  if (!supabase) return null;

  const { data, error } = await supabase.auth.getUser();
  const user = data.user;
  if (
    error ||
    !user ||
    user.is_anonymous ||
    !user.email_confirmed_at ||
    !user.email ||
    user.email.trim().toLowerCase() !== config.email ||
    user.app_metadata.provider !== "google"
  ) {
    return null;
  }

  // Checks the current JWT's own session, its age, and the active allowlist.
  const { data: allowed, error: accessError } = await supabase.rpc(
    "check_current_signup_session",
  );
  if (accessError || allowed !== true) return null;

  const metadata = user.user_metadata;
  const name = typeof metadata.full_name === "string"
    ? metadata.full_name
    : typeof metadata.name === "string" ? metadata.name : null;
  // Google identity metadata is preferred; user metadata is a display-only fallback.
  const googleIdentity = user.identities?.find((identity) => identity.provider === "google");
  const image = getGoogleProfileImage([
    googleIdentity?.identity_data?.avatar_url,
    googleIdentity?.identity_data?.picture,
    metadata.avatar_url,
    metadata.picture,
  ]);
  return { user: { id: user.id, email: user.email, name, image } };
}

export async function startAdminLogin() {
  const config = getSupabaseAuthConfig();
  if (!config) return null;
  const supabase = await createAdminSupabaseClient(true);
  if (!supabase) return null;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${config.origin}/api/auth/callback`,
      queryParams: { prompt: "select_account" },
      skipBrowserRedirect: true,
    },
  });
  return error ? null : data.url;
}

export async function endAdminSession() {
  const supabase = await createAdminSupabaseClient(true);
  if (!supabase) return false;
  const { error } = await supabase.auth.signOut({ scope: "local" });
  return !error;
}
