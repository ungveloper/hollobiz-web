"use client";

import AdminAssistant, { type AdminAssistantHandle } from "@/app/_components/admin-assistant";
import type { AdminAssistantPreferences, AdminClientOption } from "@/app/_lib/admin-assistant-preferences";
import CommonSidebar from "@/app/_components/common-sidebar";
import CommonSidebarLayout from "@/app/_components/common-sidebar-layout";
import { createContext, useCallback, useContext, useRef, type ReactNode, type RefCallback } from "react";

const AssistantRefContext = createContext<RefCallback<AdminAssistantHandle> | null>(null);

// Only the learning page mounts the assistant. The shared shell holds its reset handle.
export function AdminLearningContent({ initialPreferences,clientOptions }: { initialPreferences: AdminAssistantPreferences;clientOptions:AdminClientOption[] }) {
  const registerAssistant = useContext(AssistantRefContext);
  return <AdminAssistant ref={registerAssistant} initialPreferences={initialPreferences} clientOptions={clientOptions} />;
}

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
  const assistantRef = useRef<AdminAssistantHandle>(null);
  const registerAssistant = useCallback<RefCallback<AdminAssistantHandle>>((handle) => {
    assistantRef.current = handle;
  }, []);
  const accountName = name?.trim() || email?.split("@")[0] || "관리자";

  return (
    <AssistantRefContext.Provider value={registerAssistant}>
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
            onActiveItemClick={(id) => {
              if (id !== "learning" || !assistantRef.current) return false;
              assistantRef.current.requestNewChat();
              return true;
            }}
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
                  {
                    id: "reviews",
                    title: "학습 검토",
                    href: "/admin/reviews",
                    icon: "review",
                    active: true,
                  },
                  {
                    id: "clients",
                    title: "고객사 관리",
                    href: "/admin/clients",
                    icon: "grid",
                    active: true,
                  },
                  {
                    id: "administrators",
                    title: "관리자 관리",
                    href: "/admin/administrators",
                    icon: "users",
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
    </AssistantRefContext.Provider>
  );
}
