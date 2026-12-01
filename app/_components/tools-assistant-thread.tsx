"use client";

import ToolsAssistantComposer, {
  useToolsAssistantComposer,
} from "@/app/_components/tools-assistant-composer";
import type { ReactNode } from "react";
import { useState } from "react";

export default function ToolsAssistantThread({
  initialMessage,
}: {
  initialMessage: string;
}): ReactNode {
  const [messages, setMessages] = useState<string[]>([initialMessage]);
  const composer = useToolsAssistantComposer();

  const handleSubmit = (message: string) => {
    setMessages((prev) => [...prev, message]);
  };

  return (
    <section>
      {/* 대화 내역 */}
      {messages.map((message, index) => (
        <p key={index}>{message}</p>
      ))}

      {/* 채팅 입력창 */}
      <ToolsAssistantComposer composer={composer} onSubmit={handleSubmit} />
    </section>
  );
}
