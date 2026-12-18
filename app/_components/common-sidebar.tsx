"use client";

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
  ClipboardCheck,
  GalleryVerticalEnd,
  House,
  LayoutGrid,
  LogOut,
  SquarePen,
  Users,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";

const menuIcons = { chat: SquarePen, grid: LayoutGrid, users: Users, review: ClipboardCheck };

type SidebarItem = {
  id: string;
  title: string;
  href?: string;
  icon?: keyof typeof menuIcons;
  active?: boolean;
  disabled?: boolean;
  hint?: string;
};

export type CommonSidebarGroup = {
  id: string;
  label?: string;
  hideWhenCollapsed?: boolean;
  items: SidebarItem[];
};

type CommonSidebarProps = {
  brand: { name: string; subtitle: string; href: string; label: string };
  navId: string;
  navLabel: string;
  groups: CommonSidebarGroup[];
  account: {
    name: string;
    email: string;
    image?: string | null;
    imageReferrerPolicy?: "no-referrer";
    fallback: string;
  };
  logoutAction?: () => Promise<void>;
  onActiveItemClick?: (id: string) => boolean;
};

export default function CommonSidebar({
  brand,
  navId,
  navLabel,
  groups,
  account,
  logoutAction,
  onActiveItemClick,
}: CommonSidebarProps) {
  const pathname = usePathname();
  const { setOpenMobile, isMobile } = useSidebar();
  const portalRef = useRef<HTMLDivElement>(null);
  const logoutFormRef = useRef<HTMLFormElement>(null);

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
                aria-label={brand.label}
                tooltip={{ children: brand.name, portalContainer: portalRef }}
                render={<Link href={brand.href} />}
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
                  <span className={`font-medium truncate`}>{brand.name}</span>
                  <span className={`text-xs truncate`}>{brand.subtitle}</span>
                </div>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>

        <SidebarContent>
          <nav id={navId} aria-label={navLabel}>
            {groups.map((group) => (
              <SidebarGroup
                key={group.id}
                className={
                  group.hideWhenCollapsed
                    ? `group-data-[collapsible=icon]:hidden`
                    : undefined
                }
              >
                {group.label && (
                  <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                )}
                <SidebarMenu>
                  {group.items.map((item) => {
                    const Icon = item.icon ? menuIcons[item.icon] : undefined;
                    const active = item.active && pathname === item.href;

                    return (
                      <SidebarMenuItem key={item.id}>
                        {item.href && !item.disabled ? (
                          <SidebarMenuButton
                            isActive={active}
                            aria-current={active ? "page" : undefined}
                            tooltip={{
                              children: item.title,
                              portalContainer: portalRef,
                            }}
                            render={<Link href={item.href} />}
                            onClick={(event) => {
                              // Optional active-page action; keep standard link navigation elsewhere.
                              if (
                                !event.defaultPrevented && active && onActiveItemClick &&
                                event.button === 0 && !event.metaKey && !event.ctrlKey &&
                                !event.shiftKey && !event.altKey && onActiveItemClick(item.id)
                              ) {
                                event.preventDefault();
                              }
                              handleNavigate();
                            }}
                          >
                            {Icon && <Icon />}
                            <span>{item.title}</span>
                          </SidebarMenuButton>
                        ) : (
                          <SidebarMenuButton disabled title={item.hint}>
                            {Icon && <Icon />}
                            <span>{item.title}</span>
                          </SidebarMenuButton>
                        )}
                      </SidebarMenuItem>
                    );
                  })}
                </SidebarMenu>
              </SidebarGroup>
            ))}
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
                    {account.imageReferrerPolicy ? (
                      <>
                        <Avatar.Fallback
                          className={`absolute inset-0 flex size-full items-center justify-center rounded-lg bg-muted text-xs`}
                        >
                          {account.fallback}
                        </Avatar.Fallback>
                        {account.image && (
                          <Avatar.Image
                            keepMounted
                            referrerPolicy={account.imageReferrerPolicy}
                            alt={account.name}
                            data-slot="avatar-image"
                            className={`absolute inset-0 aspect-square size-full rounded-full object-cover data-loading:invisible data-error:invisible`}
                            src={account.image}
                          />
                        )}
                      </>
                    ) : (
                      <>
                        {account.image && (
                          <Avatar.Image
                            alt={account.name}
                            data-slot="avatar-image"
                            className={`aspect-square size-full rounded-full object-cover`}
                            src={account.image}
                          />
                        )}
                        <Avatar.Fallback
                          className={`flex size-full items-center justify-center rounded-lg bg-muted text-xs`}
                        >
                          {account.fallback}
                        </Avatar.Fallback>
                      </>
                    )}
                  </Avatar.Root>
                  <div
                    className={`grid flex-1 text-left text-sm leading-tight`}
                  >
                    <span className={`truncate font-medium`}>
                      {account.name}
                    </span>
                    <span className={`truncate text-xs`}>{account.email}</span>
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
                              {account.name}
                            </span>
                            <span className={`truncate text-xs`}>
                              {account.email}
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
                        {logoutAction && (
                          <Menu.Item
                            onClick={() =>
                              logoutFormRef.current?.requestSubmit()
                            }
                            className={`flex cursor-default items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none data-highlighted:bg-accent data-highlighted:text-accent-foreground`}
                          >
                            <LogOut className={`size-4`} />
                            로그아웃
                          </Menu.Item>
                        )}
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
      {logoutAction && (
        <form ref={logoutFormRef} action={logoutAction} hidden />
      )}
    </>
  );
}
