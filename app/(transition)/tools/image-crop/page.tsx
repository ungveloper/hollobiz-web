import ToolsContent from "@/app/_components/tools-content";
import ToolsGuide from "@/app/_components/tools-guide";
import ToolsImageCrop from "@/app/_components/tools-image-crop";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 자르기",
  robots: { index: false, follow: false },
};

export default function ToolsImageCropPage(): ReactNode {
  return (
    <ToolsContent
      id="tools-image-crop"
      title="이미지 자르기"
      headerActionInline
      headerAction={
        // 도구 사용 안내: 제목 오른쪽 버튼 → 오른쪽 패널
        <ToolsGuide title="이미지 자르기">
          <article className={`typeset typeset-content`}>
            <h2>이미지 자르기</h2>

            <p>사진에서 필요한 부분만 골라 원하는 크기로 자를 수 있어요.</p>

            <h2>사진 고르는 방법</h2>

            <p>
              사진 고르기 버튼을 누르거나, 컴퓨터에서는 사진을 화면으로 끌어다
              놓아 주세요. PNG, JPG, WebP, GIF 파일을 30MB까지 쓸 수 있어요.
              사진은 어디에도 올라가지 않고 지금 쓰시는 브라우저 안에서만
              처리돼요.
            </p>

            <h2>사용 방법</h2>

            <ol>
              <li>자르고 싶은 사진을 고릅니다.</li>
              <li>
                비율(자유, 1:1, 4:3 등)을 고르고, 네모 상자를 끌어서 옮기거나
                모서리의 동그라미를 끌어 크기를 바꿉니다.
              </li>
              <li>저장할 파일 형식을 고릅니다. 잘 모르시면 그대로 두셔도 돼요.</li>
              <li>저장하기를 누르면 다운로드 폴더에 저장돼요.</li>
            </ol>
          </article>
        </ToolsGuide>
      }
    >
      <div className={`pb-16`}>
        <ToolsImageCrop />
      </div>
    </ToolsContent>
  );
}
