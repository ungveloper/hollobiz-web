import AdminAuthLoading from "@/app/_components/admin-auth-loading";
import AdminAdministratorRegistry from "@/app/_components/admin-administrator-registry";
import { getAdminSession } from "@/app/_lib/admin-supabase-auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata: Metadata = { title: "관리자 관리 | 홀로기업", robots: { index:false, follow:false } };
async function AdministratorContent() {
  await connection();
  if (!(await getAdminSession())) redirect("/admin");
  return <AdminAdministratorRegistry />;
}
export default function AdminAdministratorsPage() {
  return <Suspense fallback={<AdminAuthLoading />}><AdministratorContent /></Suspense>;
}
