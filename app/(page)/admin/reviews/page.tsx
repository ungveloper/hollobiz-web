import AdminAuthLoading from "@/app/_components/admin-auth-loading";
import AdminReviewBrowser from "@/app/_components/admin-review-browser";
import { getAdminSession } from "@/app/_lib/admin-supabase-auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata: Metadata = { title: "학습 검토 | 홀로기업", robots: { index: false, follow: false } };
// STEP 06C: root-only read view. The review APIs recheck the root session on every request.
async function ReviewContent() {
  await connection();
  if (!(await getAdminSession())) redirect("/admin");
  return <AdminReviewBrowser />;
}
export default function AdminReviewsPage() {
  return <Suspense fallback={<AdminAuthLoading />}><ReviewContent /></Suspense>;
}
