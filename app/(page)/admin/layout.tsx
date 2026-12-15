import AdminLayout from "@/app/_components/admin-layout";
import { getAdminSession, endAdminSession } from "@/app/_lib/admin-supabase-auth";
import AdminAuthLoading from "@/app/_components/admin-auth-loading";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";

async function logout() {
  "use server";
  const signedOut = await endAdminSession();
  redirect(signedOut ? "/admin" : "/admin?error=SignOut");
}

async function AuthenticatedShell({ children }: { children: ReactNode }) {
  await connection();
  const session = await getAdminSession();
  // Keep the login page outside the sidebar. Each protected page and API must
  // still check auth independently: shared layouts persist on client navigation.
  if (!session?.user) return <>{children}</>;
  return (
    <AdminLayout
      name={session.user.name}
      email={session.user.email}
      image={session.user.image}
      logoutAction={logout}
    >
      {children}
    </AdminLayout>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<AdminAuthLoading />}>
      <AuthenticatedShell>{children}</AuthenticatedShell>
    </Suspense>
  );
}
