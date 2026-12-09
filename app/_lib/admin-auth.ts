import "server-only";

import NextAuth from "next-auth";
import Google from "next-auth/providers/google";

const SESSION_MAX_AGE = 8 * 60 * 60;

function allowedEmail() {
  return process.env.AUTH_ADMIN_EMAIL?.trim().toLowerCase();
}

export function isAdminAuthConfigured() {
  const email = allowedEmail();
  const secret = process.env.AUTH_SECRET?.trim();
  const clientId = process.env.AUTH_GOOGLE_ID?.trim();
  const clientSecret = process.env.AUTH_GOOGLE_SECRET?.trim();
  const authUrl = process.env.AUTH_URL;

  if (!email || !secret || secret.length < 32 || !clientId || !clientSecret || !authUrl) {
    return false;
  }

  try {
    const url = new URL(authUrl);
    return (
      (url.protocol === "https:" ||
        (url.protocol === "http:" && url.hostname === "localhost")) &&
      url.pathname === "/" &&
      !url.username && !url.password && !url.search && !url.hash
    );
  } catch {
    return false;
  }
}

function isAllowedEmail(email: string | null | undefined) {
  const allowed = allowedEmail();
  return Boolean(allowed && email && email.trim().toLowerCase() === allowed);
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  providers: [Google({ authorization: { params: { prompt: "select_account" } } })],
  pages: { signIn: "/admin", error: "/admin" },
  session: { strategy: "jwt", maxAge: SESSION_MAX_AGE },
  callbacks: {
    signIn({ account, profile }) {
      return (
        isAdminAuthConfigured() &&
        account?.provider === "google" &&
        profile?.email_verified === true &&
        isAllowedEmail(profile.email)
      );
    },
  },
});

// 관리자 화면 및 이후 관리자 API에서 서버 측 권한 확인에 사용한다.
export async function getAdminSession() {
  if (!isAdminAuthConfigured()) return null;

  const session = await auth();
  return isAllowedEmail(session?.user?.email) ? session : null;
}
