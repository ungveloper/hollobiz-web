"use client";

import ToolsAssistantIntro from "@/app/_components/tools-assistant-intro";
import ToolsAssistantThread from "@/app/_components/tools-assistant-thread";
import ToolsInner from "@/app/_components/tools-inner";
import { useToolsAssistantChat } from "@/app/_hooks/use-tools-assistant-chat";
import type { ReactNode } from "react";
import { useState } from "react";

export default function Tools(): ReactNode {
  const [initialMessage, setInitialMessage] = useState<string | null>(null);
  const chat = useToolsAssistantChat();

  // 최초 질문은 화면 전환과 함께 채팅 상태에 직접 전달
  const handleStart = (message: string) => {
    if (!message.trim()) return;

    void chat.sendMessage({ text: message });
    setInitialMessage(message);
  };

  return (
    <>
      {initialMessage === null ? (
        // 인트로 섹션
        <ToolsInner>
          <ToolsAssistantIntro onSubmit={handleStart} />
        </ToolsInner>
      ) : (
        // 쓰레드 섹션
        <ToolsAssistantThread chat={chat} />
      )}
    </>
  );
}
