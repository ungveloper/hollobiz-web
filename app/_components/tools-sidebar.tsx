"use client";

import { TOOLS_NAVS } from "@/app/_data/tools-navs";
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
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarRail,
  useSidebar,
} from "@/app/_shadcn/components/ui/sidebar";
import { Avatar } from "@base-ui/react/avatar";
import { Menu } from "@base-ui/react/menu";
import {
  ChevronRight,
  ChevronsUpDown,
  GalleryVerticalEnd,
  House,
  Image as ImageIcon,
  LayoutGrid,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { useId, useRef, useState } from "react";

export default function ToolsSidebar(): ReactNode {
  const pathname = usePathname();
  const { state, setOpen, setOpenMobile, isMobile } = useSidebar();
  const [isImagesOpen, setIsImagesOpen] = useState(true);
  const imagesId = useId();
  const portalRef = useRef<HTMLDivElement>(null);

  function handleNavigate() {
    if (isMobile) setOpenMobile(false);
  }

  function handleImagesToggle() {
    if (!isMobile && state === "collapsed") {
      setOpen(true);
      setIsImagesOpen(true);
      return;
    }

    setIsImagesOpen((open) => !open);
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
              <SidebarGroupLabel>업무 도구</SidebarGroupLabel>
              <SidebarMenu>
                {TOOLS_NAVS.map((group) =>
                  group.items.length === 1 ? (
                    group.items.map((item) => (
                      <SidebarMenuItem key={item.href}>
                        <SidebarMenuButton
                          isActive={pathname === item.href}
                          aria-current={
                            pathname === item.href ? "page" : undefined
                          }
                          tooltip={{
                            children: item.label,
                            portalContainer: portalRef,
                          }}
                          render={<Link href={item.href} />}
                          onClick={handleNavigate}
                        >
                          <LayoutGrid />
                          <span>{item.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))
                  ) : (
                    <SidebarMenuItem key={group.label}>
                      <SidebarMenuButton
                        type="button"
                        aria-expanded={
                          isImagesOpen && (isMobile || state !== "collapsed")
                        }
                        aria-controls={`${imagesId}-${group.label}`}
                        tooltip={{
                          children: group.label,
                          portalContainer: portalRef,
                        }}
                        onClick={handleImagesToggle}
                      >
                        <ImageIcon />
                        <span
                          className={`group-data-[collapsible=icon]:hidden`}
                        >
                          {group.label}
                        </span>
                        <ChevronRight
                          className={`ml-auto transition-transform duration-200 ${isImagesOpen ? "rotate-90" : ""}
                          group-data-[collapsible=icon]:hidden`}
                        />
                      </SidebarMenuButton>
                      <div
                        id={`${imagesId}-${group.label}`}
                        hidden={!isImagesOpen}
                      >
                        <SidebarMenuSub>
                          {group.items.map((item) => (
                            <SidebarMenuSubItem key={item.href}>
                              <SidebarMenuSubButton
                                isActive={pathname === item.href}
                                aria-current={
                                  pathname === item.href ? "page" : undefined
                                }
                                render={<Link href={item.href} />}
                                onClick={handleNavigate}
                              >
                                <span>{item.label}</span>
                              </SidebarMenuSubButton>
                            </SidebarMenuSubItem>
                          ))}
                        </SidebarMenuSub>
                      </div>
                    </SidebarMenuItem>
                  ),
                )}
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
