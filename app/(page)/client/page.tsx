import ClientUserManagement from "@/app/_components/client-user-management";
import { clientRoleLabel } from "@/app/_lib/client-user-registration";
import AdminAuthLoading from "@/app/_components/admin-auth-loading";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Badge } from "@/app/_shadcn/components/ui/badge";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/_shadcn/components/ui/card";
import { getClientAuthConfig } from "@/app/_lib/client-auth-config";
import { endClientSession, getClientAccess, startClientLogin } from "@/app/_lib/client-supabase-auth";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata: Metadata = { title: "고객사 로그인 | 홀로기업", robots: { index: false, follow: false } };
async function login() {
  "use server";
  redirect(await startClientLogin() ?? "/client?error=Configuration");
}
async function logout() {
  "use server";
  redirect(await endClientSession() ? "/client" : "/client?error=SignOut");
}
async function ClientContent({ searchParams }: { searchParams: Promise<{error?: string | string[]}> }) {
  await connection();
  const { error } = await searchParams;
  const configured = !!getClientAuthConfig();
  const session = configured ? await getClientAccess().catch(() => null) : null;
  return <main className="flex min-h-dvh items-center justify-center px-4 py-8">
    <Card className="w-full max-w-md">
      <CardHeader><CardTitle>{session ? "소속 고객사" : "고객사 로그인"}</CardTitle><CardDescription>{session ? session.email : "등록된 Google 계정으로 로그인해 주세요."}</CardDescription></CardHeader>
      <CardContent className="grid gap-4">
        {error && <Alert variant="destructive"><AlertDescription>{error === "AccessDenied" ? "등록된 활성 고객사 또는 접근 권한을 확인해 주세요." : "요청을 처리하지 못했습니다. 다시 시도해 주세요."}</AlertDescription></Alert>}
        {session ? <>
          <ul className="grid gap-2">{session.memberships.map(m => <li key={m.clientId} className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-lg border p-3"><span className="min-w-0 break-words">{m.displayName}</span><Badge variant="secondary">{clientRoleLabel[m.role]}</Badge>{m.role === "owner" && <ClientUserManagement clientId={m.clientId} displayName={m.displayName} />}</li>)}</ul>
          {session.memberships.some(m => m.role !== "public")
            ? <Button className="w-full" render={<Link href="/client/work" />} nativeButton={false}>업무 요청</Button>
            : <p className="text-sm text-muted-foreground">고객사 권한이 연결되었습니다.</p>}
          <form action={logout}><Button type="submit" variant="outline" className="w-full">로그아웃</Button></form>
        </> : <form action={login}><Button type="submit" variant="outline" disabled={!configured} className="w-full">Google로 로그인</Button></form>}
      </CardContent>
    </Card>
  </main>;
}
export default function ClientPage({ searchParams }: { searchParams: Promise<{error?: string | string[]}> }) {
  return <Suspense fallback={<AdminAuthLoading />}><ClientContent searchParams={searchParams}/></Suspense>;
}
