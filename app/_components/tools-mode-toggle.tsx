"use client";

import {
  saveToolsMode,
  useToolsMode,
  type ToolsMode,
} from "@/app/_hooks/use-tools-mode";
import { cn } from "cn";
import type { ReactNode } from "react";

const OPTIONS: readonly { mode: ToolsMode; label: string }[] = [
  { mode: "guided", label: "차근차근" },
  { mode: "all", label: "한 화면에" },
];

// 도구 화면 위쪽의 방식 전환 버튼. 누른 값도 기억한다.
export default function ToolsModeToggle(): ReactNode {
  const mode = useToolsMode();
  const current = mode === "all" ? "all" : "guided";

  return (
    <div
      role="group"
      aria-label="화면 방식"
      className="inline-flex rounded-lg bg-muted p-1"
    >
      {OPTIONS.map((option) => (
        <button
          key={option.mode}
          type="button"
          aria-pressed={current === option.mode}
          onClick={() => saveToolsMode(option.mode)}
          className={cn(
            "h-8 rounded-md px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
            current === option.mode
              ? "bg-background text-foreground shadow-xs"
              : "text-muted-foreground hover:text-foreground",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
