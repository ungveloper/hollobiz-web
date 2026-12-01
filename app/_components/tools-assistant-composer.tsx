"use client";

import { Maximize2, Minimize2, Send } from "lucide-react";
import type { ReactNode } from "react";
import { useLayoutEffect, useRef, useState } from "react";
import TextareaAutosize from "react-textarea-autosize";

const EXPAND_TRIGGER_ROWS = 5;
const MAX_ROWS = 9;
const EXPANDED_MAX_ROWS = 26;

const ROW_HEIGHT = 24;
const HEADER_HEIGHT = 64;
const COMPOSER_CHROME_HEIGHT = 62;
const MOBILE_BOTTOM_MARGIN = 24;
const INTRO_RESERVED_HEIGHT = 80;

// 모바일 확대 높이 비율 (956px 기준 768px)
const MOBILE_EXPANDED_RATIO = 768 / 956;

export function useToolsAssistantComposer() {
  const [message, setMessage] = useState("");
  const [isExpanded, setIsExpanded] = useState(false);

  const [measurement, setMeasurement] = useState({
    sectionHeight: 0,
    singleHeight: ROW_HEIGHT,
    wideHeight: ROW_HEIGHT,
    paddedHeight: ROW_HEIGHT,
    isDesktop: false,
  });

  const sectionRef = useRef<HTMLElement>(null);
  const singleMeasureRef = useRef<HTMLTextAreaElement>(null);
  const wideMeasureRef = useRef<HTMLTextAreaElement>(null);
  const paddedMeasureRef = useRef<HTMLTextAreaElement>(null);

  // 전체 화면 높이
  const viewportHeight = measurement.sectionHeight + HEADER_HEIGHT;

  // 모바일 확대 시 전체 Composer 높이
  const mobileExpandedHeight = Math.round(
    viewportHeight * MOBILE_EXPANDED_RATIO,
  );

  // 확대 상태에서 실제 입력 영역에 할당할 높이
  const expandedInputHeight = measurement.sectionHeight
    ? Math.max(
        ROW_HEIGHT,
        measurement.isDesktop
          ? Math.min(
              EXPANDED_MAX_ROWS,
              Math.floor(
                (measurement.sectionHeight -
                  COMPOSER_CHROME_HEIGHT -
                  MOBILE_BOTTOM_MARGIN) /
                  ROW_HEIGHT,
              ),
            ) * ROW_HEIGHT
          : Math.min(
              mobileExpandedHeight,
              measurement.sectionHeight - MOBILE_BOTTOM_MARGIN,
            ) - COMPOSER_CHROME_HEIGHT,
      )
    : EXPANDED_MAX_ROWS * ROW_HEIGHT;

  // 확대 상태에서 표시할 수 있는 최대 줄 수
  const expandedRows = Math.min(
    EXPANDED_MAX_ROWS,
    Math.max(1, Math.floor(expandedInputHeight / ROW_HEIGHT)),
  );

  // 일반 상태에서 표시할 수 있는 최대 줄 수
  const normalRows = measurement.sectionHeight
    ? Math.min(
        MAX_ROWS,
        Math.max(
          1,
          Math.floor(
            (measurement.sectionHeight -
              COMPOSER_CHROME_HEIGHT -
              MOBILE_BOTTOM_MARGIN -
              INTRO_RESERVED_HEIGHT) /
              ROW_HEIGHT,
          ),
        ),
      )
    : MAX_ROWS;

  // 일반 상태의 여러 줄 입력 여부
  const normalMultiline = measurement.singleHeight > ROW_HEIGHT + 1;

  // 현재 여러 줄 입력 여부
  const isMultiline = isExpanded || normalMultiline;

  // 확대 버튼 표시 여부
  const normalExpandable =
    normalMultiline &&
    measurement.wideHeight >= EXPAND_TRIGGER_ROWS * ROW_HEIGHT - 1 &&
    expandedRows > normalRows;

  const isExpandable = isExpanded || normalExpandable;

  const maxRows = isExpanded ? expandedRows : normalRows;

  // pr-10 적용에 따른 추가 줄바꿈까지 높이에 반영
  const normalInputHeight = Math.max(
    Math.min(
      normalExpandable ? measurement.paddedHeight : measurement.wideHeight,
      normalRows * ROW_HEIGHT,
    ),
    Math.min(2, normalRows) * ROW_HEIGHT,
  );

  // 현재 입력 영역의 높이
  const composerInputHeight = isExpanded
    ? expandedInputHeight
    : normalInputHeight;

  // 일반 상태의 Composer 전체 높이
  const normalComposerHeight = normalMultiline
    ? normalInputHeight + COMPOSER_CHROME_HEIGHT
    : COMPOSER_CHROME_HEIGHT - 8;

  // 입력 내용 및 화면 크기에 따른 높이 측정
  useLayoutEffect(() => {
    const section = sectionRef.current;
    const single = singleMeasureRef.current;
    const wide = wideMeasureRef.current;
    const padded = paddedMeasureRef.current;

    if (!single || !wide || !padded) return;

    const desktopMedia = window.matchMedia("(min-width: 80rem)");

    const measure = () => {
      if (!single.clientWidth || !wide.clientWidth || !padded.clientWidth) {
        return;
      }

      const next = {
        sectionHeight: section
          ? section.clientHeight
          : Math.max(0, window.innerHeight - HEADER_HEIGHT),
        singleHeight: single.scrollHeight,
        wideHeight: wide.scrollHeight,
        paddedHeight: padded.scrollHeight,
        isDesktop: desktopMedia.matches,
      };

      setMeasurement((prev) =>
        prev.sectionHeight === next.sectionHeight &&
        prev.singleHeight === next.singleHeight &&
        prev.wideHeight === next.wideHeight &&
        prev.paddedHeight === next.paddedHeight &&
        prev.isDesktop === next.isDesktop
          ? prev
          : next,
      );
    };

    measure();

    const observer = new ResizeObserver(measure);

    if (section) {
      observer.observe(section);
    } else {
      window.addEventListener("resize", measure);
    }
    observer.observe(single);
    observer.observe(wide);
    observer.observe(padded);

    desktopMedia.addEventListener("change", measure);
    document.fonts.addEventListener("loadingdone", measure);

    return () => {
      observer.disconnect();

      if (!section) {
        window.removeEventListener("resize", measure);
      }

      desktopMedia.removeEventListener("change", measure);
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, [message]);


  return {
    message,
    setMessage,
    isExpanded,
    setIsExpanded,
    sectionRef,
    singleMeasureRef,
    wideMeasureRef,
    paddedMeasureRef,
    expandedRows,
    isMultiline,
    isExpandable,
    maxRows,
    composerInputHeight,
    normalComposerHeight,
  };
}

export default function ToolsAssistantComposer({
  composer,
  onSubmit,
}: {
  composer: ReturnType<typeof useToolsAssistantComposer>;
  onSubmit: (message: string) => void;
}): ReactNode {
  const {
    message,
    setMessage,
    isExpanded,
    setIsExpanded,
    singleMeasureRef,
    wideMeasureRef,
    paddedMeasureRef,
    expandedRows,
    isMultiline,
    isExpandable,
    maxRows,
    composerInputHeight,
  } = composer;

  const handleSend = () => {
    if (!message.trim()) return;

    setMessage("");
    setIsExpanded(false);
    onSubmit(message);
  };

  return (
    <div
      data-composer-body=""
      data-composer-layout={isMultiline ? "multiline" : "single-line"}
      data-composer-expandable={isExpandable ? "" : undefined}
      data-composer-expanded={isExpanded ? "" : undefined}
      style={{
        gridTemplateRows: isMultiline
          ? `${composerInputHeight + 8}px 36px`
          : "0px 36px",
        borderRadius: isMultiline ? 28 : 26,
      }}
      className={`shrink-0 -mx-5 mb-6 p-2 grid grid-cols-[minmax(0,1fr)_36px] gap-x-2 overflow-clip border border-gray-200 bg-gray-100 transition-[grid-template-rows,border-radius] duration-200 ease-out
        motion-reduce:transition-none
        xl:mx-0 xl:mb-0`}
    >
      {/* 한 줄 입력 기준 높이 측정 */}
      <div
        aria-hidden="true"
        className={`self-start col-start-1 row-start-2 px-2 invisible overflow-hidden pointer-events-none`}
      >
        <textarea
          ref={singleMeasureRef}
          rows={1}
          value={message}
          readOnly
          tabIndex={-1}
          className={`w-full h-6 box-border overflow-hidden leading-6`}
        />
      </div>

      {/* 여러 줄 입력 기준 높이 측정 */}
      <div
        aria-hidden="true"
        className={`self-start col-span-2 col-start-1 row-start-1 px-2 invisible overflow-hidden pointer-events-none`}
      >
        <textarea
          ref={wideMeasureRef}
          rows={1}
          value={message}
          readOnly
          tabIndex={-1}
          className={`w-full h-6 box-border resize-none overflow-hidden border-0 bg-transparent text-base leading-6`}
        />
      </div>

      {/* pr-10 적용 후 높이 측정 */}
      <div
        aria-hidden="true"
        className={`self-start col-span-2 col-start-1 row-start-1 px-2 invisible overflow-hidden pointer-events-none`}
      >
        <textarea
          ref={paddedMeasureRef}
          rows={1}
          value={message}
          readOnly
          tabIndex={-1}
          className={`w-full h-6 pr-10 box-border resize-none overflow-hidden border-0 bg-transparent text-base leading-6`}
        />
      </div>

      {/* 실제 채팅 입력 영역 */}
      <div
        data-composer-input=""
        className={`h-full px-2 flex overflow-hidden
          ${
            isMultiline
              ? "col-span-2 col-start-1 row-start-1 items-start"
              : "col-start-1 row-start-2 items-center"
          }`}
      >
        <TextareaAutosize
          rows={1}
          minRows={isExpanded ? expandedRows : 1}
          maxRows={maxRows}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="무엇이든 물어보세요."
          aria-label="무엇이든 물어보세요."
          className={`w-full block box-border border-0 leading-6
            scrollbar-none [&::-webkit-scrollbar]:hidden
            ${isExpandable ? "pr-10" : ""}`}
        />
      </div>

      {/* 우측 상단 확대·축소 버튼 */}
      {isExpandable && (
        <div
          data-composer-expansion-control=""
          className={`z-20 col-start-2 row-start-1 self-start justify-self-end`}
        >
          <button
            type="button"
            aria-label={isExpanded ? "접기" : "펼치기"}
            aria-pressed={isExpanded}
            data-composer-expand-toggle=""
            title={isExpanded ? "접기" : "펼치기"}
            onClick={() => setIsExpanded((prev) => !prev)}
            className={`shrink-0 size-8 flex justify-center items-center rounded-full text-gray-500 transition-colors
              hover:bg-gray-200 hover:text-gray-800
              focus-visible:ring-2 focus-visible:ring-gray-400`}
          >
            {isExpanded ? (
              <Minimize2 className={`size-5`} />
            ) : (
              <Maximize2 className={`size-5`} />
            )}
          </button>
        </div>
      )}

      {/* 전송 버튼 영역 */}
      <div
        data-composer-trailing-controls="true"
        className={`col-start-2 row-start-2 flex justify-end items-center`}
      >
        <button
          type="button"
          aria-label="메시지 전송"
          onClick={handleSend}
          className={`shrink-0 size-9 flex justify-center items-center rounded-full bg-blue-600
            focus-visible:ring-2 focus-visible:ring-blue-400`}
        >
          <Send className={`size-4 text-white`} />
        </button>
      </div>
    </div>
  );
}
