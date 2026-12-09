import {
  getAdminSession,
  isAdminAuthConfigured,
  signIn,
  signOut,
} from "@/app/_lib/admin-auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "관리자 | 홀로기업",
  robots: { index: false, follow: false },
};

async function login() {
  "use server";
  if (!isAdminAuthConfigured()) redirect("/admin?error=Configuration");
  await signIn("google", { redirectTo: "/admin" });
}

async function logout() {
  "use server";
  if (!isAdminAuthConfigured()) redirect("/admin");
  await signOut({ redirectTo: "/admin" });
}

type AdminSearchParams = Promise<{ error?: string | string[] }>;

async function AdminContent({ searchParams }: { searchParams: AdminSearchParams }) {
  await connection();
  const { error } = await searchParams;
  const configured = isAdminAuthConfigured();
  const session = await getAdminSession();

  if (session?.user) {
    return (
      <div className={`w-full flex flex-col gap-5`}>
        <h1 className={`font-semibold text-2xl`}>관리자</h1>
        <p className={`text-sm text-muted-foreground`}>관리자 인증이 완료되었습니다.</p>
        <form action={logout}>
          <button type="submit" className={`w-full h-11 rounded-lg border border-border font-medium text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring`}>
            로그아웃
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className={`w-full flex flex-col gap-5`}>
      <div className={`flex flex-col gap-2 text-center`}>
        <h1 className={`font-semibold text-2xl`}>홀로기업 관리자</h1>
        <p className={`text-sm text-muted-foreground`}>관리자 계정으로 로그인해 주세요.</p>
      </div>
      {!configured ? (
        <p role="alert" className={`text-sm text-destructive`}>관리자 로그인 설정이 필요합니다.</p>
      ) : error ? (
        <p role="alert" className={`text-sm text-destructive`}>
          {error === "AccessDenied" ? "관리자 접근 권한이 없는 계정입니다." : "로그인하지 못했습니다. 다시 시도해 주세요."}
        </p>
      ) : null}
      <form action={login}>
        <button type="submit" disabled={!configured} className={`w-full h-11 rounded-lg border border-border font-medium text-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50`}>
          Google로 로그인
        </button>
      </form>
    </div>
  );
}

export default function AdminPage({ searchParams }: { searchParams: AdminSearchParams }) {
  return (
    <main id="admin" className={`min-h-dvh px-4 flex justify-center items-center`}>
      <section className={`max-w-sm w-full p-6 rounded-2xl border border-border bg-background`}>
        <Suspense fallback={<p role="status" className={`text-sm text-muted-foreground`}>로그인 상태 확인 중...</p>}>
          <AdminContent searchParams={searchParams} />
        </Suspense>
      </section>
    </main>
  );
}
