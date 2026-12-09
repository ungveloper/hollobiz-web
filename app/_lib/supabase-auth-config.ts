import "server-only";

export const SUPABASE_AUTH_COOKIE = "hollobiz-supabase-auth";

export function getSupabaseAuthConfig() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY?.trim();
  const email = process.env.AUTH_ADMIN_EMAIL?.trim().toLowerCase();
  const appUrl = process.env.APP_URL?.trim();

  if (!url || !key?.startsWith("sb_publishable_") || !email || !appUrl) {
    return null;
  }

  try {
    const project = new URL(url);
    const app = new URL(appUrl);
    if (
      !/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(project.origin) ||
      project.href !== `${project.origin}/` ||
      (app.protocol !== "https:" &&
        !(app.protocol === "http:" && app.hostname === "localhost")) ||
      app.href !== `${app.origin}/`
    ) {
      return null;
    }

    return { url: project.origin, key, email, origin: app.origin };
  } catch {
    return null;
  }
}

export function supabaseAuthCookieOptions(origin: string) {
  return {
    name: SUPABASE_AUTH_COOKIE,
    path: "/",
    httpOnly: true,
    sameSite: "lax" as const,
    secure: new URL(origin).protocol === "https:",
  };
}
