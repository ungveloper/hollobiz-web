import ToolsInner from "@/app/_components/tools-inner";
import type { ReactNode } from "react";

// Match ToolsContent's sticky header, spacing and content width, using the
// admin scope so CommonSidebarLayout's trigger and backdrop stay in sync.
export default function AdminContent({ id, title, headerAction, children }: {
  id: string;
  title: string;
  headerAction?: ReactNode;
  children?: ReactNode;
}): ReactNode {
  return (
    <section id={id} data-slot="admin-content" className="min-h-dvh w-full min-w-0 shrink-0">
      <header className="sticky top-0 z-10 bg-background">
        <ToolsInner>
          <div className="flex flex-nowrap items-center justify-between gap-3 xl:gap-4">
            <h1 className="h-(--admin-header-height) flex min-w-0 flex-1 items-center pl-10 text-lg font-medium xl:pl-0 xl:text-2xl xl:font-semibold">
              <span className="truncate">{title}</span>
            </h1>
            {headerAction != null && (
              <div className="flex shrink-0 items-center justify-end gap-2">{headerAction}</div>
            )}
          </div>
        </ToolsInner>
      </header>
      <ToolsInner variant="content">{children}</ToolsInner>
    </section>
  );
}
