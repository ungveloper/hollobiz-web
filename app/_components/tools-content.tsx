import ToolsInner from "@/app/_components/tools-inner";
import type { ReactNode } from "react";

export default function ToolsContent({
  id,
  title,
  headerAction,
  children,
}: {
  id: string;
  title: string;
  headerAction?: ReactNode;
  children?: ReactNode;
}): ReactNode {
  const hasHeaderAction = headerAction != null;

  return (
    <section
      id={id}
      data-slot="tools-content"
      className={`min-h-dvh w-full min-w-0 shrink-0`}
    >
      {/* 도구 페이지 공통 Header */}
      <header
        className={`sticky top-0 z-10 bg-background
            ${
              hasHeaderAction
                ? `pb-2
                xl:pb-0`
                : ``
            }`}
      >
        <ToolsInner>
          <div
            className={`flex flex-col gap-0
              xl:flex-row xl:items-center xl:justify-between xl:gap-4`}
          >
            <h1
              className={`h-(--tools-header-height) flex min-w-0 items-center pl-10 text-lg font-medium
                xl:pl-0 xl:text-2xl xl:font-semibold`}
            >
              {title}
            </h1>

            {hasHeaderAction && (
              <div className={`min-w-0 -mt-2 xl:mt-0 xl:shrink-0`}>
                {headerAction}
              </div>
            )}
          </div>
        </ToolsInner>
      </header>

      {/* 도구 페이지 공통 본문 */}
      <ToolsInner variant="content">{children}</ToolsInner>
    </section>
  );
}
