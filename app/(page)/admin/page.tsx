import AdminAssistant from "@/app/_components/admin-assistant";
import AdminLayout from "@/app/_components/admin-layout";
import {
  getAdminSession,
  startAdminLogin,
  endAdminSession,
} from "@/app/_lib/admin-supabase-auth";
import { getSupabaseAuthConfig } from "@/app/_lib/supabase-auth-config";
import { Button } from "@/app/_shadcn/components/ui/button";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";

export const metadata: Metadata = {
  title: "관리자 | 홀로기업",
  robots: { index: false, follow: false },
};

async function login() {
  "use server";
  const url = await startAdminLogin();
  redirect(url ?? "/admin?error=Configuration");
}

async function logout() {
  "use server";
  const signedOut = await endAdminSession();
  redirect(signedOut ? "/admin" : "/admin?error=SignOut");
}

type AdminSearchParams = Promise<{ error?: string | string[] }>;

async function AdminContent({
  searchParams,
}: {
  searchParams: AdminSearchParams;
}) {
  await connection();
  const { error } = await searchParams;
  const configured = getSupabaseAuthConfig() !== null;
  const session = await getAdminSession();

  if (session?.user) {
    return (
      <AdminLayout
        name={session.user.name}
        email={session.user.email}
        image={session.user.image}
        logoutAction={logout}
      >
        {error === "SignOut" && (
          <p role="alert" className={`absolute top-(--admin-header-height) left-4 z-20 text-sm text-destructive`}>
            로그아웃하지 못했습니다. 다시 시도해 주세요.
          </p>
        )}
        <AdminAssistant />
      </AdminLayout>
    );
  }

  return (
    <AdminLoginFrame>
      <div className={`w-full flex flex-col gap-5`}>
        <div className={`flex flex-col gap-2 text-center`}>
          <h1 className={`font-semibold text-2xl`}>홀로기업 관리자</h1>
          <p className={`text-sm text-muted-foreground`}>
            관리자 계정으로 로그인해 주세요.
          </p>
        </div>
        {!configured ? (
          <p role="alert" className={`text-sm text-destructive`}>
            관리자 로그인 설정이 필요합니다.
          </p>
        ) : error ? (
          <p role="alert" className={`text-sm text-destructive`}>
            {error === "AccessDenied"
              ? "관리자 접근 권한이 없는 계정입니다."
              : "로그인하지 못했습니다. 다시 시도해 주세요."}
          </p>
        ) : null}
        <form action={login}>
          <Button
            type="submit"
            variant="outline"
            disabled={!configured}
            className={`w-full h-11 rounded-lg`}
          >
            Google로 로그인
          </Button>
        </form>
      </div>
    </AdminLoginFrame>
  );
}

function AdminLoginFrame({ children }: { children: ReactNode }) {
  return (
    <main
      id="admin"
      className={`min-h-dvh px-4 flex justify-center items-center`}
    >
      <section
        className={`max-w-sm w-full p-6 rounded-2xl border border-border bg-background`}
      >
        {children}
      </section>
    </main>
  );
}

export default function AdminPage({
  searchParams,
}: {
  searchParams: AdminSearchParams;
}) {
  return (
    <Suspense
      fallback={
        <AdminLoginFrame>
          <p role="status" className={`text-sm text-muted-foreground`}>
            로그인 상태 확인 중...
          </p>
        </AdminLoginFrame>
      }
    >
      <AdminContent searchParams={searchParams} />
    </Suspense>
  );
}
