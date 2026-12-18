import CommonFooter from "@/app/_components/common-footer";
import CommonHeader from "@/app/_components/common-header";
import CommonSidebar from "@/app/_components/common-sidebar";
import CommonSidebarLayout from "@/app/_components/common-sidebar-layout";
import ToolsModeDialog from "@/app/_components/tools-mode-dialog";
import ToolsOverlay from "@/app/_components/tools-overlay";
import { RECENT_CHAT_PREVIEWS } from "@/app/_data/tools-navs";
import type { ReactNode } from "react";

export default function ToolsLayout({
  children,
  isOverlay = false,
  showHeader = false,
  showFooter = false,
}: {
  children: ReactNode;
  isOverlay?: boolean;
  showHeader?: boolean;
  showFooter?: boolean;
}): ReactNode {
  const header = showHeader ? <CommonHeader /> : null;
  const footer = showFooter ? <CommonFooter /> : null;

  const content = (
    <CommonSidebarLayout
      scope="tools"
      sidebar={
        <CommonSidebar
          brand={{
            name: "홀로기업",
            subtitle: "업무 도구",
            href: "/tools",
            label: "홀로기업 업무 도구",
          }}
          navId="tools-sidebar"
          navLabel="업무 도구 메뉴"
          groups={[
            {
              id: "tools",
              items: [
                {
                  id: "new-chat",
                  title: "새 채팅",
                  href: "/tools",
                  icon: "chat",
                },
                {
                  id: "all-tools",
                  title: "모든 도구 보기",
                  href: "/tools/list",
                  icon: "grid",
                  active: true,
                },
              ],
            },
            {
              id: "recent-chat",
              label: "최근 대화 기록",
              hideWhenCollapsed: true,
              items: RECENT_CHAT_PREVIEWS.map((item) => ({
                id: item.id,
                title: item.title,
                disabled: true,
                hint: "예시 대화 (저장 및 복원 미연동)",
              })),
            },
          ]}
          account={{
            name: "shadcn",
            email: "m@example.com",
            image: "https://ui.shadcn.com/avatars/shadcn.jpg",
            fallback: "CN",
          }}
        />
      }
    >
      {children}
      {/* 처음 방문 시 화면 방식 선택(브라우저에 기억) */}
      <ToolsModeDialog />
    </CommonSidebarLayout>
  );

  if (isOverlay) {
    return <ToolsOverlay>{content}</ToolsOverlay>;
  }

  return (
    <div
      className={`w-full h-dvh ${showHeader ? "pt-20" : ""} flex flex-col overflow-y-auto bg-background`}
    >
      {header}
      {content}
      {footer}
    </div>
  );
}
