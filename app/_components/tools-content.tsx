import ToolsInner from "@/app/_components/tools-inner";
import type { ReactNode } from "react";

export default function ToolsContent({
  id,
  title,
  headerAction,
  headerActionInline = false,
  children,
}: {
  id: string;
  title: string;
  headerAction?: ReactNode;
  // true면 모바일에서도 제목과 한 줄(제목 왼쪽, 버튼 오른쪽). 검색창처럼 넓은 요소는 false.
  headerActionInline?: boolean;
  children?: ReactNode;
}): ReactNode {
  const hasHeaderAction = headerAction != null;
  const stacked = hasHeaderAction && !headerActionInline;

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
              stacked
                ? `pb-2
                xl:pb-0`
                : ``
            }`}
      >
        <ToolsInner>
          <div
            className={
              stacked
                ? `flex flex-col gap-0
              xl:flex-row xl:items-center xl:justify-between xl:gap-4`
                : `flex items-center justify-between gap-3 xl:gap-4`
            }
          >
            <h1
              className={`h-(--tools-header-height) flex min-w-0 items-center pl-10 text-lg font-medium
                xl:pl-0 xl:text-2xl xl:font-semibold`}
            >
              <span className={`truncate`}>{title}</span>
            </h1>

            {hasHeaderAction && (
              <div
                className={
                  stacked
                    ? `min-w-0 -mt-2 xl:mt-0 xl:shrink-0`
                    : `flex shrink-0 items-center justify-end gap-2`
                }
              >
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
