"use client";

import type { useToolsAssistantComposer } from "@/app/_hooks/use-tools-assistant-composer";
import { Maximize2, Minimize2, Send } from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import TextareaAutosize from "react-textarea-autosize";

const subscribeHydration = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

export default function ToolsAssistantComposer({
  composer,
  onSubmit,
  controls,
}: {
  composer: ReturnType<typeof useToolsAssistantComposer>;
  onSubmit: (message: string) => void;
  controls?: ReactNode;
}): ReactNode {
  const {
    message,
    setMessage,
    setCompositionActive,
    isExpanded,
    setIsExpanded,
    singleMeasureRef,
    wideMeasureRef,
    paddedMeasureRef,
    expandedRows,
    minRows,
    isMultiline,
    isExpandable,
    maxRows,
    composerInputHeight,
  } = composer;

  const hasControls = controls != null;
  // SSR can paint the admin textarea before React has hydrated its handlers.
  // Keep it read-only until hydration, without moving or hiding the element.
  const inputReady = useSyncExternalStore(
    subscribeHydration,
    clientSnapshot,
    hasControls ? serverSnapshot : clientSnapshot,
  );
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const lastInputValue = useRef("");

  // The controls-enabled composer keeps one native, uncontrolled textarea.
  // Typing updates the mirror state for measurement, but never writes the
  // value or selection back to the active input. Only explicit external
  // changes (send/reset/edit) are synchronized here.
  useLayoutEffect(() => {
    if (!hasControls || lastInputValue.current === message) return;
    const input = inputRef.current;
    if (!input) return;
    if (input.value !== message) input.value = message;
    lastInputValue.current = message;
  }, [hasControls, message]);

  const handleSend = () => {
    const text = hasControls ? inputRef.current?.value ?? message : message;
    if (!inputReady || !text.trim()) return;

    setMessage("");
    setIsExpanded(false);
    onSubmit(text);
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (!inputReady || event.nativeEvent.isComposing || event.keyCode === 229) return;

    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      if (event.repeat) return;
      handleSend();
    }
  };

  return (
    <div
      data-composer-body=""
      data-composer-layout={isMultiline ? "multiline" : "single-line"}
      data-composer-expandable={isExpandable ? "" : undefined}
      data-composer-expanded={isExpanded ? "" : undefined}
      style={
        {
          "--composer-input-height": `${Math.min(composerInputHeight, maxRows * 24)}px`,
          "--composer-multiline-rows": `${composerInputHeight + 8}px 36px`,
          "--composer-rows": isMultiline
            ? "var(--composer-multiline-rows)"
            : "0px 36px",
          "--composer-radius": isMultiline ? "28px" : "26px",
        } as CSSProperties
      }
      className={`shrink-0 mb-6 p-2 grid grid-rows-[var(--composer-rows)] rounded-[var(--composer-radius)]
        ${hasControls ? "grid-cols-[minmax(0,1fr)_fit-content(65%)_36px] max-md:grid-cols-[minmax(0,1fr)_0px_36px] max-md:grid-rows-[var(--composer-multiline-rows)] max-md:rounded-[28px]" : "grid-cols-[minmax(0,1fr)_36px]"}
        gap-x-2 overflow-clip border border-gray-200 bg-gray-100 transition-[grid-template-rows,border-radius] duration-200 ease-out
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
        className={`self-start ${hasControls ? "col-span-3" : "col-span-2"} col-start-1 row-start-1 px-2 invisible overflow-hidden pointer-events-none`}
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
        className={`self-start ${hasControls ? "col-span-3" : "col-span-2"} col-start-1 row-start-1 px-2 invisible overflow-hidden pointer-events-none`}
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
              ? `${hasControls ? "col-span-3" : "col-span-2"} col-start-1 row-start-1 items-start`
              : "col-start-1 row-start-2 items-center"
          }
          ${hasControls ? "max-md:col-span-3 max-md:col-start-1 max-md:row-start-1 max-md:items-start" : ""}`}
      >
        {hasControls ? (
          <textarea
            ref={inputRef}
            readOnly={!inputReady}
            rows={1}
            onCompositionStart={() => setCompositionActive(true)}
            onCompositionEnd={() => setCompositionActive(false)}
            onBlur={() => setCompositionActive(false)}
            onChange={(event) => {
              const value = event.currentTarget.value;
              lastInputValue.current = value;
              setMessage(value);
            }}
            onKeyDown={handleKeyDown}
            placeholder="무엇이든 물어보세요."
            className={`w-full min-w-0 block box-border resize-none border-0 leading-6 overflow-y-auto
              ${isMultiline ? "h-[var(--composer-input-height)]" : "h-6"} max-md:h-[var(--composer-input-height)]
              scrollbar-none [&::-webkit-scrollbar]:hidden
              ${isExpandable ? "pr-10" : ""}`}
          />
        ) : (
          <TextareaAutosize
            rows={1}
            minRows={isExpanded ? expandedRows : minRows}
            maxRows={maxRows}
            value={message}
            onChange={(event) => setMessage(event.currentTarget.value)}
            onKeyDown={handleKeyDown}
            placeholder="무엇이든 물어보세요."
            className={`w-full block box-border border-0 leading-6
              scrollbar-none [&::-webkit-scrollbar]:hidden
              ${isExpandable ? "pr-10" : ""}`}
          />
        )}
      </div>

      {/* 우측 상단 확대·축소 버튼 */}
      {isExpandable && (
        <div
          data-composer-expansion-control=""
          className={`z-20 ${hasControls ? "col-start-3" : "col-start-2"} row-start-1 self-start justify-self-end`}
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

      {/* 관리자 전용 선택 영역 (업무 도구에서는 렌더링하지 않음) */}
      {hasControls && (
        <div className={`col-start-2 max-md:col-start-1 max-md:col-span-2 row-start-2 flex min-w-0 items-center justify-end`}>
          {controls}
        </div>
      )}

      {/* 전송 버튼 영역 */}
      <div
        data-composer-trailing-controls="true"
        className={`${hasControls ? "col-start-3" : "col-start-2"} row-start-2 flex justify-end items-center`}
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
