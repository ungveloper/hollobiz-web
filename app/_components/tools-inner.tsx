import { ReactNode } from "react";

export default function ToolsInner({
  children,
}: {
  children: ReactNode;
}): ReactNode {
  return (
    <div className="mx-auto max-w-tools-content w-full px-5">{children}</div>
  );
}
