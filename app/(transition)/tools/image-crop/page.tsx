import ToolsContent from "@/app/_components/tools-content";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 자르기",
  robots: { index: false, follow: false },
};

export default function ToolsImageCrop(): ReactNode {
  return (
    <ToolsContent id="tools-image-crop" title="이미지 자르기">
      {/* 이미지 자르기 콘텐츠 */}
    </ToolsContent>
  );
}
