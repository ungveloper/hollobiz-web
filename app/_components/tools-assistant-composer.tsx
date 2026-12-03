"use client";

import type { useToolsAssistantComposer } from "@/app/_hooks/use-tools-assistant-composer";
import { Maximize2, Minimize2, Send } from "lucide-react";
import type { ReactNode } from "react";
import TextareaAutosize from "react-textarea-autosize";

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
      className={`shrink-0 mb-6 p-2 grid grid-cols-[minmax(0,1fr)_36px] gap-x-2 overflow-clip border border-gray-200 bg-gray-100 transition-[grid-template-rows,border-radius] duration-200 ease-out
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
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || event.keyCode === 229) return;

            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();

              if (event.repeat) return;

              handleSend();
            }
          }}
          placeholder="무엇이든 물어보세요."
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
