"use client";

import { RECENT_CHAT_PREVIEWS } from "@/app/_data/tools-navs";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/app/_shadcn/components/ui/sidebar";
import { Avatar } from "@base-ui/react/avatar";
import { Menu } from "@base-ui/react/menu";
import {
  ChevronsUpDown,
  GalleryVerticalEnd,
  House,
  LayoutGrid,
  SquarePen,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useRef } from "react";

export default function ToolsSidebar(): ReactNode {
  const pathname = usePathname();
  const { setOpenMobile, isMobile } = useSidebar();
  const portalRef = useRef<HTMLDivElement>(null);

  function handleNavigate() {
    if (isMobile) setOpenMobile(false);
  }

  return (
    <>
      <Sidebar collapsible="icon" variant="sidebar" portalContainer={portalRef}>
        <SidebarHeader className={isMobile ? `pr-12` : undefined}>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                size="lg"
                aria-label="홀로기업 업무 도구"
                tooltip={{ children: "홀로기업", portalContainer: portalRef }}
                render={<Link href="/tools" />}
                onClick={handleNavigate}
              >
                <div
                  className={`flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground`}
                >
                  <GalleryVerticalEnd className={`size-4`} />
                </div>
                <div
                  className={`min-w-0 grid flex-1 text-sm leading-tight text-left group-data-[collapsible=icon]:hidden`}
                >
                  <span className={`font-medium truncate`}>홀로기업</span>
                  <span className={`text-xs truncate`}>업무 도구</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        <SidebarContent>
          <nav id="tools-sidebar" aria-label="업무 도구 메뉴">
            <SidebarGroup>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    tooltip={{
                      children: "새 채팅",
                      portalContainer: portalRef,
                    }}
                    render={<Link href="/tools" />}
                    onClick={handleNavigate}
                  >
                    <SquarePen />
                    <span>새 채팅</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    isActive={pathname === "/tools/list"}
                    aria-current={
                      pathname === "/tools/list" ? "page" : undefined
                    }
                    tooltip={{
                      children: "모든 도구 보기",
                      portalContainer: portalRef,
                    }}
                    render={<Link href="/tools/list" />}
                    onClick={handleNavigate}
                  >
                    <LayoutGrid />
                    <span>모든 도구 보기</span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroup>

            {/* 실제 대화 저장 및 복원 연동 전 구조 확인용 예시 */}
            <SidebarGroup className={`group-data-[collapsible=icon]:hidden`}>
              <SidebarGroupLabel>최근 대화 기록</SidebarGroupLabel>
              <SidebarMenu>
                {RECENT_CHAT_PREVIEWS.map((item) => (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      disabled
                      title="예시 대화 (저장 및 복원 미연동)"
                    >
                      <span>{item.title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                ))}
              </SidebarMenu>
            </SidebarGroup>
          </nav>
        </SidebarContent>

        <SidebarFooter>
          <SidebarMenu className={`gap-0`}>
            <SidebarMenuItem>
              <Menu.Root>
                <Menu.Trigger
                  data-slot="dropdown-menu-trigger"
                  render={<SidebarMenuButton size="lg" />}
                  className={`data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground data-popup-open:bg-sidebar-accent data-popup-open:text-sidebar-accent-foreground`}
                >
                  <Avatar.Root
                    data-slot="avatar"
                    data-size="default"
                    className={`group/avatar relative flex size-8 shrink-0 select-none after:absolute after:inset-0 after:rounded-full after:border after:border-border after:mix-blend-darken data-[size=lg]:size-10 data-[size=sm]:size-6 dark:after:mix-blend-lighten h-8 w-8 rounded-lg`}
                  >
                    <Avatar.Image
                      alt="shadcn"
                      data-slot="avatar-image"
                      className={`aspect-square size-full rounded-full object-cover`}
                      src="https://ui.shadcn.com/avatars/shadcn.jpg"
                    />
                    <Avatar.Fallback
                      className={`flex size-full items-center justify-center rounded-lg bg-muted text-xs`}
                    >
                      CN
                    </Avatar.Fallback>
                  </Avatar.Root>
                  <div
                    className={`grid flex-1 text-left text-sm leading-tight`}
                  >
                    <span className={`truncate font-medium`}>shadcn</span>
                    <span className={`truncate text-xs`}>m@example.com</span>
                  </div>
                  <ChevronsUpDown className={`ml-auto size-4`} />
                </Menu.Trigger>
                <Menu.Portal container={portalRef}>
                  <Menu.Positioner
                    side={isMobile ? "bottom" : "right"}
                    align="end"
                    sideOffset={4}
                    className={`z-50`}
                  >
                    <Menu.Popup
                      className={`min-w-56 w-(--anchor-width) rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-none`}
                    >
                      <Menu.Group>
                        <Menu.GroupLabel className={`px-2 py-1.5 text-sm`}>
                          <div
                            className={`grid flex-1 text-left text-sm leading-tight`}
                          >
                            <span className={`truncate font-medium`}>
                              shadcn
                            </span>
                            <span className={`truncate text-xs`}>
                              m@example.com
                            </span>
                          </div>
                        </Menu.GroupLabel>
                        <Menu.Separator
                          className={`-mx-1 my-1 h-px bg-border`}
                        />
                        <Menu.LinkItem
                          render={<Link href="/" />}
                          closeOnClick
                          onClick={handleNavigate}
                          className={`flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground`}
                        >
                          <House className={`size-4`} />
                          홈으로
                        </Menu.LinkItem>
                      </Menu.Group>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
        <SidebarRail />
      </Sidebar>

      {/* Keep mobile sheets and tooltips inside the native modal, not document.body. */}
      <div ref={portalRef} className={`contents`} />
    </>
  );
}
