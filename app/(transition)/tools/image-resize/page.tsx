import ToolsContent from "@/app/_components/tools-content";
import ToolsGuide from "@/app/_components/tools-guide";
import ToolsImageResize from "@/app/_components/tools-image-resize";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 크기 조절",
  robots: { index: false, follow: false },
};

export default function ToolsImageResizePage(): ReactNode {
  return (
    <ToolsContent
      id="tools-image-resize"
      title="이미지 크기 조절"
      headerActionInline
      headerAction={
        // 도구 사용 안내: 제목 오른쪽 버튼 → 오른쪽 패널
        <ToolsGuide title="이미지 크기 조절">
          <article className={`typeset typeset-content`}>
            <h2>이미지 크기 조절</h2>

            <p>사진의 가로·세로 크기를 원하는 숫자나 비율로 바꿀 수 있어요.</p>

            <h2>사진 고르는 방법</h2>

            <p>
              사진 고르기 버튼을 누르거나, 컴퓨터에서는 사진을 화면으로 끌어다
              놓아 주세요. PNG, JPG, WebP, GIF 파일을 30MB까지 쓸 수 있어요.
              사진은 어디에도 올라가지 않고 지금 쓰시는 브라우저 안에서만
              처리돼요.
            </p>

            <h2>사용 방법</h2>

            <ol>
              <li>크기를 바꾸고 싶은 사진을 고릅니다.</li>
              <li>
                25%·50% 같은 버튼을 누르거나 가로·세로 숫자를 직접 넣습니다.
                원본 비율 유지를 켜 두면 한쪽만 넣어도 나머지가 자동으로
                맞춰져요.
              </li>
              <li>저장할 파일 형식을 고릅니다. 잘 모르시면 그대로 두셔도 돼요.</li>
              <li>저장하기를 누르면 다운로드 폴더에 저장돼요.</li>
            </ol>
          </article>
        </ToolsGuide>
      }
    >
      <div className={`pb-16`}>
        <ToolsImageResize />
      </div>
    </ToolsContent>
  );
}
