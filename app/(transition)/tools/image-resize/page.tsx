import ToolsContent from "@/app/_components/tools-content";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 크기 조절",
  robots: { index: false, follow: false },
};

export default function ToolsImageResize(): ReactNode {
  return (
    <ToolsContent id="tools-image-resize" title="이미지 크기 조절">
      {/* 이미지 크기 조절 콘텐츠 */}
    </ToolsContent>
  );
}
