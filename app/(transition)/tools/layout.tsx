import ToolsLayout from "@/app/_components/tools-layout";
import type { ReactNode } from "react";

export default function Layout({
  children,
}: {
  children: ReactNode;
}): ReactNode {
  return <ToolsLayout>{children}</ToolsLayout>;
}
