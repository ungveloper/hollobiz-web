import ToolsContent from "@/app/_components/tools-content";
import ToolsGuide from "@/app/_components/tools-guide";
import ToolsImageCompress from "@/app/_components/tools-image-compress";
import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 용량 줄이기",
  robots: { index: false, follow: false },
};

export default function ToolsImageCompressPage(): ReactNode {
  return (
    <ToolsContent
      id="tools-image-compress"
      title="이미지 용량 줄이기"
      headerActionInline
      headerAction={
        // 도구 사용 안내: 제목 오른쪽 버튼 → 오른쪽 패널
        <ToolsGuide title="이미지 용량 줄이기">
          <article className={`typeset typeset-content`}>
            <h2>이미지 용량 줄이기</h2>

            <p>
              용량이 커서 메신저·메일·게시판에 올리기 어려운 사진을 보기 좋은
              화질 그대로 가볍게 줄여 드려요.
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
              <li>용량을 줄일 사진을 고릅니다.</li>
              <li>
                얼마나 줄일지 고릅니다. 잘 모르시면 &lsquo;보통으로
                줄이기&rsquo;를 추천해요. 아주 큰 사진은 긴 쪽을 1920px로
                맞춰서 더 많이 줄일 수 있어요.
              </li>
              <li>줄어든 용량을 확인합니다.</li>
              <li>저장하기를 누르면 다운로드 폴더에 저장돼요.</li>
            </ol>

            <p>
              JPG 사진은 JPG로, 그 밖의 사진은 투명 배경을 지키는 WebP로
              저장돼요. 다른 형식이 필요하시면 이어서 &lsquo;이미지 형식
              바꾸기&rsquo;를 써 보세요.
            </p>
          </article>
        </ToolsGuide>
      }
    >
      <div className={`pb-16`}>
        <ToolsImageCompress />
      </div>
    </ToolsContent>
  );
}
