import CommonSidebar from "@/app/_components/common-sidebar";
import CommonSidebarLayout from "@/app/_components/common-sidebar-layout";
import type { ReactNode } from "react";

export default function AdminLayout({
  children,
  name,
  email,
  image,
  logoutAction,
}: {
  children: ReactNode;
  name?: string | null;
  email?: string | null;
  image?: string | null;
  logoutAction: () => Promise<void>;
}): ReactNode {
  const accountName = name?.trim() || email?.split("@")[0] || "관리자";

  return (
    <CommonSidebarLayout
      scope="admin"
      sidebar={
        <CommonSidebar
          brand={{
            name: "홀로기업",
            subtitle: "관리자",
            href: "/admin",
            label: "홀로기업 관리자",
          }}
          navId="admin-sidebar"
          navLabel="관리자 메뉴"
          groups={[
            {
              id: "admin",
              items: [
                {
                  id: "learning",
                  title: "AI 학습",
                  href: "/admin",
                  icon: "chat",
                  active: true,
                },
              ],
            },
          ]}
          account={{
            name: accountName,
            email: email || "",
            image,
            imageReferrerPolicy: "no-referrer",
            fallback: Array.from(accountName)
              .slice(0, 2)
              .join("")
              .toUpperCase(),
          }}
          logoutAction={logoutAction}
        />
      }
    >
      {children}
    </CommonSidebarLayout>
  );
}
