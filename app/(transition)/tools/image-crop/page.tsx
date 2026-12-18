import ToolsContent from "@/app/_components/tools-content";
import ToolsModeToggle from "@/app/_components/tools-mode-toggle";
import ToolsImageCrop from "@/app/_components/tools-image-crop";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 자르기",
  robots: { index: false, follow: false },
};

export default function ToolsImageCropPage(): ReactNode {
  return (
    <ToolsContent id="tools-image-crop" title="이미지 자르기" headerAction={<ToolsModeToggle />}>
      <div className={`flex flex-col gap-10 pb-16`}>
        {/* 이미지 자르기 콘텐츠 */}
        <ToolsImageCrop />

        {/* 도구 사용 안내 */}
        <article className={`typeset typeset-content`}>
          <h2>이미지 자르기</h2>

          <p>이미지에서 필요한 영역만 선택하여 원하는 크기로 자를 수 있습니다.</p>

          <h2>이미지 첨부 방법</h2>

          <p>
            작업할 이미지 파일을 선택하거나 끌어다 놓아 주세요. PNG, JPG, WebP,
            GIF 파일을 30MB까지 사용할 수 있으며, 이미지는 서버로 전송되지 않고
            사용 중인 브라우저 안에서만 처리됩니다.
          </p>

          <h2>이미지 자르기 사용 방법</h2>

          <ol>
            <li>자르려는 이미지를 첨부합니다.</li>
            <li>
              비율(자유, 1:1, 4:3 등)을 고르고, 영역을 끌어서 옮기거나 모서리를
              끌어 크기를 바꿉니다.
            </li>
            <li>자른 크기와 저장 형식을 확인합니다.</li>
            <li>자른 이미지 저장 버튼으로 완성된 이미지를 저장합니다.</li>
          </ol>
        </article>
      </div>
    </ToolsContent>
  );
}
