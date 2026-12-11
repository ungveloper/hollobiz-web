"use client";

import ToolsAssistantComposer from "@/app/_components/tools-assistant-composer";
import { useToolsAssistantComposer } from "@/app/_hooks/use-tools-assistant-composer";
import type { CSSProperties, ReactNode, RefObject } from "react";
import { useRef } from "react";

export default function ToolsAssistantIntro({
  onSubmit,
  title = "How can I help you?",
  controls,
  inputSectionRef,
}: {
  onSubmit: (message: string) => void;
  title?: string;
  controls?: ReactNode;
  inputSectionRef?: RefObject<HTMLElement | null>;
}): ReactNode {
  const localSectionRef = useRef<HTMLElement>(null);
  const sectionRef = inputSectionRef ?? localSectionRef;
  const composer = useToolsAssistantComposer(sectionRef, controls != null);
  const { isExpanded, normalComposerHeight, normalMobileComposerHeight } = composer;

  return (
    <section
      ref={sectionRef}
      className={`h-dvh pt-(--tools-header-height,var(--admin-header-height,0px)) grid grid-cols-1 grid-rows-[minmax(0,1fr)]
        xl:px-0 xl:pb-16`}
    >
      {/* 독립적인 인트로 문구 영역 */}
      <div aria-hidden={isExpanded} className={`col-start-1 row-start-1`}>
        <div
          style={
            {
              "--normal-composer-height": `${normalComposerHeight}px`,
              "--normal-mobile-composer-height": `${normalMobileComposerHeight}px`,
            } as CSSProperties
          }
          className={`h-[max(0px,calc(100%-var(--normal-composer-height)-24px))] flex justify-center items-center overflow-hidden
            ${controls != null ? "max-md:h-[max(0px,calc(100%-var(--normal-mobile-composer-height)-24px))]" : ""}
            xl:h-[max(0px,calc((100%-var(--normal-composer-height))/2))] xl:items-end`}
        >
          <p
            className={`font-semibold text-2xl
              ${isExpanded ? "invisible" : "visible"}
              xl:py-6`}
          >
            {title}
          </p>
        </div>
      </div>

      {/* 독립적인 채팅 입력 레이아웃 */}
      <div className={`col-start-1 row-start-1 flex flex-col`}>
        {/* 상단 여유 공간 */}
        <div aria-hidden="true" className={`flex-1`} />

        {/* 채팅 입력창 */}
        <ToolsAssistantComposer
          composer={composer}
          onSubmit={onSubmit}
          controls={controls}
        />

        {/* 데스크톱 중앙 정렬을 위한 하단 여유 공간 */}
        <div
          aria-hidden="true"
          className={`hidden
            xl:block xl:flex-1`}
        />
      </div>
    </section>
  );
}
