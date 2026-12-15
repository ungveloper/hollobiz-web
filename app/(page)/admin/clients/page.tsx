import AdminAuthLoading from "@/app/_components/admin-auth-loading";
import AdminClientRegistry from "@/app/_components/admin-client-registry";
import { getAdminSession } from "@/app/_lib/admin-supabase-auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata: Metadata = { title: "고객사 관리 | 홀로기업", robots: { index: false, follow: false } };
async function RegistryContent() {
  await connection();
  if (!(await getAdminSession())) redirect("/admin");
  return <AdminClientRegistry />;
}
export default function AdminClientsPage() {
  return <Suspense fallback={<AdminAuthLoading />}><RegistryContent /></Suspense>;
}
