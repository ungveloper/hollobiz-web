import CommonFooter from "@/app/_components/common-footer";
import CommonHeader from "@/app/_components/common-header";
import ToolsOverlay from "@/app/_components/tools-overlay";
import ToolsSidebar from "@/app/_components/tools-sidebar";
import {
  SidebarInset,
  SidebarProvider,
  SidebarTrigger,
} from "@/app/_shadcn/components/ui/sidebar";
import { TooltipProvider } from "@/app/_shadcn/components/ui/tooltip";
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
    <TooltipProvider>
      <SidebarProvider>
        <ToolsSidebar />
        <SidebarInset
          id="tools"
          className={`group/tools-layout [--tools-header-height:--spacing(16)]
            group-has-data-[collapsible=icon]/sidebar-wrapper:[--tools-header-height:--spacing(12)]`}
        >
          <div className={`sticky top-0 z-20 h-0 shrink-0 pointer-events-none`}>
            <header
              data-slot="tools-header"
              className={`absolute inset-x-0 top-0 z-20 h-(--tools-header-height) pointer-events-none flex items-center gap-2 transition-[width,height] ease-linear`}
            >
              {/* Header 그라디언트 및 블러 */}
              <div
                aria-hidden="true"
                className={`absolute inset-0 bg-linear-to-b from-background via-background/40 via-45% to-transparent backdrop-blur-sm
                  mask-[linear-gradient(to_bottom,black_0%,black_15%,rgba(0,0,0,0.8)_55%,rgba(0,0,0,0.3)_75%,transparent_100%)]
                  group-has-data-[slot=tools-content]/tools-layout:hidden`}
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
