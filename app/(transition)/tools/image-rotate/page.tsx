import ToolsContent from "@/app/_components/tools-content";
import ToolsGuide from "@/app/_components/tools-guide";
import ToolsImageRotate from "@/app/_components/tools-image-rotate";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 돌리기·뒤집기",
  robots: { index: false, follow: false },
};

export default function ToolsImageRotatePage(): ReactNode {
  return (
    <ToolsContent
      id="tools-image-rotate"
      title="이미지 돌리기·뒤집기"
      headerActionInline
      headerAction={
        // 도구 사용 안내: 제목 오른쪽 버튼 → 오른쪽 패널
        <ToolsGuide title="이미지 돌리기·뒤집기">
          <article className={`typeset typeset-content`}>
            <h2>이미지 돌리기·뒤집기</h2>

            <p>
              옆으로 누워 있거나 거꾸로 찍힌 사진을 바로 세우고, 거울처럼
              좌우나 위아래로 뒤집어 드려요.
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
              <li>돌릴 사진을 고릅니다.</li>
              <li>
                왼쪽·오른쪽으로 돌리기, 좌우·위아래 뒤집기 버튼을 원하는
                모양이 될 때까지 눌러 주세요. 누를 때마다 바로 보여요.
              </li>
              <li>저장할 파일 형식을 고르고 저장하기를 누릅니다.</li>
            </ol>

            <p>
              잘못 눌렀다면 &ldquo;처음 모양으로 되돌리기&rdquo;를 누르면
              돼요. 사진 화질은 그대로예요.
            </p>
          </article>
        </ToolsGuide>
      }
    >
      <div className={`pb-16`}>
        <ToolsImageRotate />
      </div>
    </ToolsContent>
  );
}
