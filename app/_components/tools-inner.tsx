import { cn } from "cn";
import type { ReactNode } from "react";

export default function ToolsInner({
  children,
  className,
  variant = "default",
}: {
  children: ReactNode;
  className?: string;
  variant?: "default" | "content";
}): ReactNode {
  return (
    <div
      data-slot="tools-inner"
      className={cn(
        "mx-auto max-w-tools-content w-full px-4",
        variant === "content" && "pt-4",
        className,
      )}
    >
      {children}
    </div>
  );
}
