import AdminAuthLoading from "@/app/_components/admin-auth-loading";
import AdminReviewBrowser from "@/app/_components/admin-review-browser";
import { getAdminSession } from "@/app/_lib/admin-supabase-auth";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";

export const metadata: Metadata = { title: "학습 검토 | 홀로기업", robots: { index: false, follow: false } };
// STEP 06C: root-only view. The review APIs recheck the root session on every request.
// The user ID is passed only to label the signed-in root's own decisions in the history ("나").
async function ReviewContent() {
  await connection();
  const session = await getAdminSession();
  if (!session) redirect("/admin");
  return <AdminReviewBrowser me={session.user.id} />;
}
export default function AdminReviewsPage() {
  return <Suspense fallback={<AdminAuthLoading />}><ReviewContent /></Suspense>;
}
