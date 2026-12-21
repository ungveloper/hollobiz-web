import ToolsContent from "@/app/_components/tools-content";
import ToolsGuide from "@/app/_components/tools-guide";
import ToolsImageConvert from "@/app/_components/tools-image-convert";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 형식 바꾸기",
  robots: { index: false, follow: false },
};

export default function ToolsImageConvertPage(): ReactNode {
  return (
    <ToolsContent
      id="tools-image-convert"
      title="이미지 형식 바꾸기"
      headerActionInline
      headerAction={
        // 도구 사용 안내: 제목 오른쪽 버튼 → 오른쪽 패널
        <ToolsGuide title="이미지 형식 바꾸기">
          <article className={`typeset typeset-content`}>
            <h2>이미지 형식 바꾸기</h2>

            <p>
              사진 파일 형식을 PNG, JPG, WebP 중 원하는 것으로 바꿔 드려요.
              &ldquo;이 형식은 올릴 수 없어요&rdquo; 같은 안내를 받았을 때
              써 보세요.
            </p>

            <h2>사진 고르는 방법</h2>

            <p>
              사진 고르기 버튼을 누르거나, 컴퓨터에서는 사진을 화면으로 끌어다
              놓아 주세요. PNG, JPG, WebP, GIF 파일을 30MB까지 쓸 수 있어요.
              사진은 어디에도 올라가지 않고 지금 쓰시는 브라우저 안에서만
              처리돼요.
            </p>

            <h2>사용 방법</h2>

            <ol>
              <li>형식을 바꿀 사진을 고릅니다.</li>
              <li>
                바꿀 형식을 고릅니다. 일반 사진은 JPG, 글자·로고·투명 배경은
                PNG, 홈페이지용은 WebP가 좋아요.
              </li>
              <li>바꿔서 저장하기를 누르면 다운로드 폴더에 저장돼요.</li>
            </ol>

            <p>
              JPG로 바꾸면 투명한 부분은 흰색이 돼요. 움직이는 GIF는 첫
              장면만 저장돼요.
            </p>
          </article>
        </ToolsGuide>
      }
    >
      <div className={`pb-16`}>
        <ToolsImageConvert />
      </div>
    </ToolsContent>
  );
}
