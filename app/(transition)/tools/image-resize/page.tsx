import ToolsContent from "@/app/_components/tools-content";
import ToolsModeToggle from "@/app/_components/tools-mode-toggle";
import ToolsImageResize from "@/app/_components/tools-image-resize";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 크기 조절",
  robots: { index: false, follow: false },
};

export default function ToolsImageResizePage(): ReactNode {
  return (
    <ToolsContent id="tools-image-resize" title="이미지 크기 조절" headerAction={<ToolsModeToggle />}>
      <div className={`flex flex-col gap-10 pb-16`}>
        {/* 이미지 크기 조절 콘텐츠 */}
        <ToolsImageResize />

        {/* 도구 사용 안내 */}
        <article className={`typeset typeset-content`}>
          <h2>이미지 크기 조절</h2>

          <p>이미지의 가로·세로 크기를 원하는 픽셀 값이나 비율로 바꿀 수 있습니다.</p>

          <h2>이미지 첨부 방법</h2>

          <p>
            작업할 이미지 파일을 선택하거나 끌어다 놓아 주세요. PNG, JPG, WebP,
            GIF 파일을 30MB까지 사용할 수 있으며, 이미지는 서버로 전송되지 않고
            사용 중인 브라우저 안에서만 처리됩니다.
          </p>

          <h2>이미지 크기 조절 사용 방법</h2>

          <ol>
            <li>크기를 바꿀 이미지를 첨부합니다.</li>
            <li>
              25%·50% 같은 비율 버튼을 누르거나 가로·세로 값을 직접 입력합니다.
              원본 비율 유지를 켜 두면 한쪽만 입력해도 나머지가 자동으로 맞춰집니다.
            </li>
            <li>저장 형식과 화질을 고릅니다.</li>
            <li>크기 바꾼 이미지 저장 버튼으로 완성된 이미지를 저장합니다.</li>
          </ol>
        </article>
      </div>
    </ToolsContent>
  );
}
