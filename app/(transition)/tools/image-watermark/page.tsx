import ToolsContent from "@/app/_components/tools-content";
import ToolsGuide from "@/app/_components/tools-guide";
import ToolsImageWatermark from "@/app/_components/tools-image-watermark";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지에 글자 넣기",
  robots: { index: false, follow: false },
};

export default function ToolsImageWatermarkPage(): ReactNode {
  return (
    <ToolsContent
      id="tools-image-watermark"
      title="이미지에 글자 넣기"
      headerActionInline
      headerAction={
        // 도구 사용 안내: 제목 오른쪽 버튼 → 오른쪽 패널
        <ToolsGuide title="이미지에 글자 넣기">
          <article className={`typeset typeset-content`}>
            <h2>이미지에 글자 넣기</h2>

            <p>
              사진에 가게 이름, 인스타그램 주소, 전화번호 같은 글자(워터마크)를
              넣어 드려요. 상품 사진이나 메뉴 사진을 다른 곳에서 함부로 쓰기
              어려워지고, 사진만 봐도 우리 가게를 알릴 수 있어요.
            </p>

            <h2>사진 고르는 방법</h2>

            <p>
              사진 고르기 버튼을 누르거나, 컴퓨터에서는 사진을 화면으로 끌어다
              놓아 주세요. PNG, JPG, WebP, GIF 파일을 30MB까지 쓸 수 있어요.
              사진과 글자는 어디에도 올라가지 않고 지금 쓰시는 브라우저
              안에서만 처리돼요.
            </p>

            <h2>사용 방법</h2>

            <ol>
              <li>글자를 넣을 사진을 고릅니다.</li>
              <li>넣을 글자를 한 줄로 입력합니다(40자까지).</li>
              <li>
                위치, 글자 크기, 글자 색, 진하기를 고릅니다. 처음 설정(오른쪽
                아래, 보통 크기, 흰 글자)을 그대로 써도 괜찮아요.
              </li>
              <li>저장할 파일 형식을 고르고 저장하기를 누릅니다.</li>
            </ol>

            <p>
              밝은 사진에는 검은 글자, 어두운 사진에는 흰 글자가 잘 보여요.
              사진을 함부로 쓰지 못하게 하려면 &ldquo;사진 전체에 여러
              번&rdquo;을 골라 주세요. 다른 사진으로 처음부터 해도 입력한
              글자와 설정은 그대로 남아 있어요.
            </p>
          </article>
        </ToolsGuide>
      }
    >
      <div className={`pb-16`}>
        <ToolsImageWatermark />
      </div>
    </ToolsContent>
  );
}
