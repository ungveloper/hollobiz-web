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

      {/* 도구 사용 안내 */}
      <article className={`typeset typeset-content`}>
        <h2>이미지 자르기</h2>

        <p>이미지에서 필요한 영역만 선택하여 원하는 크기로 자를 수 있습니다.</p>

        <h2>이미지 첨부 방법</h2>

        <p>작업할 이미지 파일을 첨부해 주세요.</p>

        <h2>이미지 자르기 사용 방법</h2>

        <ol>
          <li>자르려는 이미지를 첨부합니다.</li>
          <li>이미지에서 원하는 영역을 선택합니다.</li>
          <li>작업 결과를 확인합니다.</li>
          <li>완성된 이미지를 저장합니다.</li>
        </ol>
      </article>
    </ToolsContent>
  );
}
