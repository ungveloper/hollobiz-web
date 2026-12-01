import type { ReactNode } from "react";

export default function ImageResize(): ReactNode {
  return (
    <section id="tools-image-resize" className={`flex flex-col gap-3`}>
      <h1 className={`font-semibold text-2xl`}>이미지 크기 조절</h1>
      <p className={`text-sm text-gray-600`}>
        기능 준비 중 · 공통 레이아웃과 라우팅을 확인하는 예시 페이지입니다.
      </p>
    </section>
  );
}
