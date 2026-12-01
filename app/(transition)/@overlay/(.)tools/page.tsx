import Tools from "@/app/(transition)/tools";
import ToolsLayout from "@/app/_components/tools-layout";
import type { ReactNode } from "react";

export default function InterceptedTools(): ReactNode {
  return (
    <ToolsLayout isOverlay>
      <Tools />
    </ToolsLayout>
  );
}
