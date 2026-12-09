"use client";

import ToolsAssistantComposer from "@/app/_components/tools-assistant-composer";
import ToolsAssistantThreadMessage from "@/app/_components/tools-assistant-thread-message";
import ToolsInner from "@/app/_components/tools-inner";
import type { useToolsAssistantChat } from "@/app/_hooks/use-tools-assistant-chat";
import { useToolsAssistantComposer } from "@/app/_hooks/use-tools-assistant-composer";
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@/app/_shadcn/components/ui/message-scroller";
import { toast } from "@/app/_shadcn/components/ui/toast";
import { TooltipProvider } from "@/app/_shadcn/components/ui/tooltip";
import {
  Trace,
  TraceLine,
  TraceTitle,
} from "@/app/_shadcn/components/ui/trace";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import "streamdown/styles.css";

export default function ToolsAssistantThread({
  chat,
  controls,
  requestBody,
}: {
  chat: ReturnType<typeof useToolsAssistantChat>;
  controls?: ReactNode;
  requestBody?: Record<string, string>;
}): ReactNode {
  const { messages, sendMessage, status, regenerate, error } = chat;
  const sectionRef = useRef<HTMLElement>(null);
  const composer = useToolsAssistantComposer(sectionRef, controls != null);
  const composerAreaRef = useRef<HTMLDivElement>(null);
  const isBusy = status === "submitted" || status === "streaming";

  const lastMessage = messages[messages.length - 1];
  const lastMessageId = lastMessage?.id;

  // AI 답변이 도착하기 전까지 처리 상태 표시
  const isWaitingForAnswer =
    isBusy &&
    (lastMessage?.role !== "assistant" ||
      !lastMessage.parts.some(
        (part) =>
          (part.type === "text" || part.type === "reasoning") &&
          part.text.trim().length > 0,
      ));

  // 채팅 입력창 영역의 휠 이벤트를 대화 내역으로 전달
  useEffect(() => {
    const composerArea = composerAreaRef.current;

    const viewport = sectionRef.current?.querySelector<HTMLDivElement>(
      '[data-slot="message-scroller-viewport"]',
    );

    if (!composerArea || !viewport) return;

    const handleWheel = (event: WheelEvent) => {
      // 브라우저 확대 및 가로 스크롤은 기존 동작 유지
      if (
        event.ctrlKey ||
        event.deltaY === 0 ||
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
      ) {
        return;
      }

      const target = event.target;

      // 입력창 자체에 스크롤이 필요한 경우 기존 동작 유지
      if (target instanceof HTMLTextAreaElement) {
        const canScrollUp = target.scrollTop > 0;

        const canScrollDown =
          target.scrollTop + target.clientHeight < target.scrollHeight - 1;

        if (
          (event.deltaY < 0 && canScrollUp) ||
          (event.deltaY > 0 && canScrollDown)
        ) {
          return;
        }
      }

      // 상위 페이지 및 Footer 스크롤 방지
      event.preventDefault();

      // 마우스 휠의 스크롤 단위 보정
      const deltaY =
        event.deltaMode === WheelEvent.DOM_DELTA_LINE
          ? event.deltaY * 16
          : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
            ? event.deltaY * viewport.clientHeight
            : event.deltaY;

      // 대화 내역 스크롤
      viewport.scrollTop += deltaY;
    };

    composerArea.addEventListener("wheel", handleWheel, {
      passive: false,
    });

    return () => {
      composerArea.removeEventListener("wheel", handleWheel);
    };
  }, [sectionRef]);

  // 메시지 전송
  const handleSubmit = (message: string) => {
    if (isBusy) {
      // 기존 Composer는 전송 시 입력값을 비우므로 다시 복원
      composer.setMessage(message);

      toast.add({
        type: "warning",
        title: "답변을 생성하고 있습니다.",
        description: "현재 답변이 완료된 후 다시 전송해 주세요.",
      });

      return;
    }

    if (!message.trim()) return;
    if (requestBody) {
      void sendMessage({ text: message }, { body: requestBody });
    } else {
      void sendMessage({ text: message });
    }
  };

  // 사용자 메시지를 입력창에 다시 불러오기
  const handleEdit = (message: string) => {
    composer.setMessage(message);
  };

  // 마지막 AI 응답 재생성 (임시 데이터 스트리밍)
  const handleRetry = (id: string) => {
    if (isBusy || id !== lastMessageId) return;
    void regenerate({
      messageId: id,
      ...(requestBody ? { body: requestBody } : {}),
    });
  };

  return (
    <section
      ref={sectionRef}
      className={`w-full min-w-0 shrink-0 h-dvh flex flex-col
        xl:pb-6`}
    >
      {/* 대화 내역 */}
      <div className={`min-h-0 flex-1 flex flex-col`}>
        <TooltipProvider>
          <MessageScrollerProvider autoScroll>
            <MessageScroller className={`min-h-0 flex-1`}>
              <MessageScrollerViewport
                className={`scroll-pt-(--tools-header-height,var(--admin-header-height,0px))`}
              >
                <MessageScrollerContent
                  aria-busy={isBusy}
                  className={`mx-auto max-w-tools-content w-full px-4 pt-[calc(var(--tools-header-height,var(--admin-header-height,0px))+var(--spacing)*6)] pb-10 flex flex-col gap-8 text-sm`}
                >
                  {messages.map((message) => {
                    if (message.role === "system") return null;

                    const content = message.parts
                      .map((part) => (part.type === "text" ? part.text : ""))
                      .join("");

                    const reasoning = message.parts.filter(
                      (part) => part.type === "reasoning",
                    );

                    const isLastMessage = message.id === lastMessageId;
                    const isStreaming =
                      message.role === "assistant" &&
                      isLastMessage &&
                      status === "streaming";

                    if (
                      message.role === "assistant" &&
                      isLastMessage &&
                      isWaitingForAnswer &&
                      !content.trim()
                    ) {
                      return null;
                    }

                    return (
                      <MessageScrollerItem
                        key={message.id}
                        messageId={message.id}
                        scrollAnchor={message.role === "user"}
                      >
                        <ToolsAssistantThreadMessage
                          message={{
                            id: message.id,
                            role: message.role,
                            content,
                            reasoning,
                          }}
                          isStreaming={isStreaming}
                          canRetry={isLastMessage && !isBusy}
                          onEdit={handleEdit}
                          onRetry={handleRetry}
                        />
                      </MessageScrollerItem>
                    );
                  })}

                  {/* AI 답변 처리 대기 상태 */}
                  {isWaitingForAnswer && (
                    <MessageScrollerItem>
                      <Trace>
                        <TraceLine status="running">
                          <TraceTitle>생각 중</TraceTitle>
                        </TraceLine>
                      </Trace>
                    </MessageScrollerItem>
                  )}

                  {error && (
                    <MessageScrollerItem>
                      <p role="alert" className={`text-sm text-destructive`}>
                        {error.message}
                      </p>
                    </MessageScrollerItem>
                  )}
                </MessageScrollerContent>
              </MessageScrollerViewport>

              <MessageScrollerButton />
            </MessageScroller>
          </MessageScrollerProvider>
        </TooltipProvider>
      </div>

      {/* 채팅 입력창 */}
      <div ref={composerAreaRef} className={`shrink-0`}>
        <ToolsInner>
          <ToolsAssistantComposer
            composer={composer}
            onSubmit={handleSubmit}
            controls={controls}
          />
        </ToolsInner>
      </div>
    </section>
  );
}
