import ClientWorkBoard, { type WorkBoardClient } from "@/app/_components/client-work-board";
import AdminAuthLoading from "@/app/_components/admin-auth-loading";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/_shadcn/components/ui/card";
import { getClientAuthConfig } from "@/app/_lib/client-auth-config";
import { getClientAccess } from "@/app/_lib/client-supabase-auth";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata: Metadata = { title: "업무 요청 | 홀로기업", robots: { index: false, follow: false } };
// STEP 09-1: owner, admin and staff members only. Memberships are read again by every API call.
async function WorkContent({ searchParams }: { searchParams: Promise<{ client?: string | string[] }> }) {
  await connection();
  if (!getClientAuthConfig()) redirect("/client?error=Configuration");
  const session = await getClientAccess().catch(() => null);
  if (!session) redirect("/client");
  const clients: WorkBoardClient[] = session.memberships.flatMap(m => m.role === "owner" || m.role === "admin" || m.role === "staff" ? [{ clientId: m.clientId, displayName: m.displayName, role: m.role }] : []);
  if (!clients.length) return <main className="flex min-h-dvh items-center justify-center px-4 py-8">
    <Card className="w-full max-w-md"><CardHeader><CardTitle>업무 요청</CardTitle><CardDescription>업무 요청은 대표 관리자, 일반 관리자, 직원만 사용할 수 있어요.</CardDescription></CardHeader>
      <CardContent><Button variant="outline" className="w-full" render={<Link href="/client" />} nativeButton={false}>고객사 홈으로</Button></CardContent></Card>
  </main>;
  const { client } = await searchParams;
  const wanted = typeof client === "string" ? client : "";
  return <ClientWorkBoard clients={clients} initialClientId={clients.some(c => c.clientId === wanted) ? wanted : clients[0].clientId} />;
}
export default function ClientWorkPage({ searchParams }: { searchParams: Promise<{ client?: string | string[] }> }) {
  return <Suspense fallback={<AdminAuthLoading />}><WorkContent searchParams={searchParams} /></Suspense>;
}
