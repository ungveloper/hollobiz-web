import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/app/_shadcn/components/ui/sidebar";
import { TooltipProvider } from "@/app/_shadcn/components/ui/tooltip";
import type { ReactNode } from "react";

const scopeStyles = {
  tools: {
    inset: `group/tools-layout [--tools-header-height:--spacing(16)]
            group-has-data-[collapsible=icon]/sidebar-wrapper:[--tools-header-height:--spacing(12)]`,
    header: `h-(--tools-header-height)`,
    mask: `group-has-data-[slot=tools-content]/tools-layout:hidden`,
  },
  admin: {
    inset: `group/admin-layout [--admin-header-height:--spacing(16)]
            group-has-data-[collapsible=icon]/sidebar-wrapper:[--admin-header-height:--spacing(12)]`,
    header: `h-(--admin-header-height)`,
    mask: `group-has-data-[slot=admin-content]/admin-layout:hidden`,
  },
};

export default function CommonSidebarLayout({
  children,
  sidebar,
  scope,
}: {
  children: ReactNode;
  sidebar: ReactNode;
  scope: keyof typeof scopeStyles;
}): ReactNode {
  const styles = scopeStyles[scope];

  return (
    <TooltipProvider>
      <SidebarProvider>
        {sidebar}
        <SidebarInset id={scope} className={styles.inset}>
          <div className={`sticky top-0 z-20 h-0 shrink-0 pointer-events-none`}>
            <header
              data-slot={`${scope}-header`}
              className={`absolute inset-x-0 top-0 z-20 ${styles.header} pointer-events-none flex items-center gap-2 transition-[width,height] ease-linear`}
            >
              <div
                aria-hidden="true"
                className={`absolute inset-0 bg-linear-to-b from-background via-background/40 via-45% to-transparent backdrop-blur-sm
                  mask-[linear-gradient(to_bottom,black_0%,black_15%,rgba(0,0,0,0.8)_55%,rgba(0,0,0,0.3)_75%,transparent_100%)]
                  ${styles.mask}`}
              />
              <div
                className={`relative pointer-events-auto px-4 flex items-center gap-2`}
              >
                <SidebarTrigger
                  className={`-ml-1 size-7! rounded-[min(var(--radius-md),12px)]! in-data-[slot=button-group]:rounded-lg!`}
                />
              </div>
            </header>
          </div>
          {children}
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  );
}
