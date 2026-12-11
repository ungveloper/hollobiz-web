"use client";

import { toast } from "@/app/_shadcn/components/ui/toast";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useState } from "react";

export function useAdminAssistantChat() {
  const [transport] = useState(() =>
    new DefaultChatTransport<UIMessage>({
      api: "/api/admin/assistant",
      credentials: "same-origin",
      prepareSendMessagesRequest: ({ body, messages }) => ({
        body: {
          clientId: body?.clientId,
          minimumRole: body?.minimumRole,
          messages: messages.map((message) => ({
            role: message.role,
            text: message.parts
              .map((part) => part.type === "text" ? part.text : "")
              .join(""),
          })),
        },
      }),
    }),
  );

  return useChat({
    transport,
    onError: () => {
      toast.add({
        type: "error",
        title: "답변을 생성하지 못했습니다.",
        description: "잠시 후 다시 시도하거나 새 대화를 시작해 주세요.",
      });
    },
  });
}
