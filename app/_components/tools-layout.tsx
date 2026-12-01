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

        <SidebarInset id="tools">
          <header
            className={`h-16 flex shrink-0 items-center gap-2 transition-[width,height] ease-linear
            group-has-data-[collapsible=icon]/sidebar-wrapper:h-12`}
          >
            <div className={`px-4 flex items-center gap-2`}>
              <SidebarTrigger
                className={`-ml-1 size-7! rounded-[min(var(--radius-md),12px)]! in-data-[slot=button-group]:rounded-lg!`}
              />
            </div>
          </header>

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
