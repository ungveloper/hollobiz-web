import type { ReactNode } from "react";

// STEP 08-1: 차근차근(단계형) 화면의 공통 틀. 한 번에 한 가지만 묻고 큰 버튼으로 다음 단계로 간다.
// 새 도구도 이 틀에 단계별 제목·안내·내용·버튼만 넣으면 같은 방식으로 동작한다.
export default function ToolsStepFrame({
  step,
  total,
  title,
  hint,
  children,
  footer,
}: {
  step: number; // 1부터
  total: number;
  title: string;
  hint?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
}): ReactNode {
  return (
    <section
      data-slot="tools-step-frame"
      aria-labelledby={`tools-step-${step}`}
      className="flex flex-col gap-6"
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <span className="shrink-0 text-sm font-medium text-muted-foreground">
            {step} / {total} 단계
          </span>
          <div
            className="flex h-1.5 flex-1 gap-1"
            role="progressbar"
            aria-label="진행 단계"
            aria-valuemin={1}
            aria-valuemax={total}
            aria-valuenow={step}
          >
            {Array.from({ length: total }, (_, index) => (
              <span
                key={index}
                className={`h-full flex-1 rounded-full ${index < step ? "bg-primary" : "bg-muted"}`}
              />
            ))}
          </div>
        </div>
        <h2
          id={`tools-step-${step}`}
          className="text-2xl font-semibold tracking-tight text-balance"
        >
          {title}
        </h2>
        {hint && <p className="text-base text-muted-foreground">{hint}</p>}
      </div>
      {children}
      {footer && (
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-between">
          {footer}
        </div>
      )}
    </section>
  );
}
