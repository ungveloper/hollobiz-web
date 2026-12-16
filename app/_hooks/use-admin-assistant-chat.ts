"use client";

import { toast } from "@/app/_shadcn/components/ui/toast";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useMemo, useState } from "react";

const errorMessages: Readonly<Record<string, string>> = {
  BUDGET_UNCONFIGURED: "해당 고객사의 월간 AI 예산이 설정되지 않았습니다.",
  BUDGET_EXCEEDED: "해당 고객사의 사용 가능한 AI 예산이 부족합니다.",
  BUDGET_UNRESOLVED: "정산되지 않은 AI 비용이 있어 요청을 진행할 수 없습니다.",
  BUDGET_MODEL_UNSUPPORTED: "선택된 AI 모델의 비용 설정을 확인해 주세요.",
  CLIENT_NOT_READY: "해당 고객사가 활성화되지 않았거나 중지되었습니다.",
  CONNECTION_REVERIFY_REQUIRED: "고객사 연결 설정을 다시 검증해 주세요.",
  CLIENT_NOT_CONFIGURED: "해당 고객사의 AI 연결 설정을 확인해 주세요.",
  UNAUTHORIZED: "관리자 로그인이 필요합니다.",
  AI_RATE_LIMITED: "AI 요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.",
  AI_TIMEOUT: "AI 응답 시간이 초과되었습니다.",
  REQUEST_ABORTED: "AI 요청이 중단되었습니다.",
  BILLING_START_FAILED: "AI 비용 예약에 실패했습니다. 관리자에게 문의해 주세요.",
  BILLING_FINISH_FAILED: "AI 비용 정산을 확인해야 합니다. 관리자에게 문의해 주세요.",
};

function getErrorMessage(error: Error): string {
  let code = error.message;
  try {
    const payload: unknown = JSON.parse(code);
    if (payload && typeof payload === "object" && "code" in payload && typeof payload.code === "string") {
      code = payload.code;
    }
  } catch {
    // Stream failures may arrive as plain error codes instead of JSON.
  }
  return Object.hasOwn(errorMessages, code)
    ? errorMessages[code]
    : "답변을 생성하지 못했습니다. 연결 상태를 확인해 주세요.";
}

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

  const chat = useChat({
    transport,
    onError: (error) => {
      toast.add({
        type: "error",
        title: "답변을 생성하지 못했습니다.",
        description: getErrorMessage(error),
      });
    },
  });

  // Normalize only the admin display error. Keep the original chat state,
  // transport, methods and shared /tools thread unchanged.
  const error = useMemo(() => chat.error ? new Error(getErrorMessage(chat.error)) : undefined, [chat.error]);
  return { ...chat, error };
}
