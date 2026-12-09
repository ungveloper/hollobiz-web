"use client";

import ToolsAssistantIntro from "@/app/_components/tools-assistant-intro";
import ToolsAssistantThread from "@/app/_components/tools-assistant-thread";
import ToolsInner from "@/app/_components/tools-inner";
import { useAdminAssistantChat } from "@/app/_hooks/use-admin-assistant-chat";
import type { ReactNode } from "react";
import { useState } from "react";

export default function AdminAssistant(): ReactNode {
  const [initialMessage, setInitialMessage] = useState<string | null>(null);
  const chat = useAdminAssistantChat();

  const handleStart = (message: string) => {
    if (!message.trim()) return;

    void chat.sendMessage({ text: message });
    setInitialMessage(message);
  };

  return initialMessage === null ? (
    <ToolsInner>
      <ToolsAssistantIntro title="무엇을 학습할까요?" onSubmit={handleStart} />
    </ToolsInner>
  ) : (
    <ToolsAssistantThread chat={chat} />
  );
}
