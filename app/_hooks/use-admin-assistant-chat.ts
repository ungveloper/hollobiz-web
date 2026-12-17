"use client";

import { toast } from "@/app/_shadcn/components/ui/toast";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useMemo, useState } from "react";

const errorMessages: Readonly<Record<string, string>> = {
  CONVERSATION_NOT_CONFIGURED: "고객사의 대화 저장 연결을 확인해 주세요.",
  KNOWLEDGE_UNAVAILABLE: "승인된 지식 조회를 확인하지 못했습니다. 고객사 연결과 조회 한도를 확인해 주세요.",
  ANSWER_EVIDENCE_INVALID: "답변의 승인 지식 출처를 확인하지 못해 표시하지 않았습니다. AI 사용 비용은 발생했을 수 있습니다.",
  ANSWER_CONTEXT_CHANGED: "답변 생성 중 권한 또는 승인 정보가 변경되어 답변을 표시하지 않았습니다. 비용 및 대화 저장 상태를 확인해 주세요.",
  INVALID_CONVERSATION: "대화 연결 정보가 유효하지 않습니다. 새 대화를 시작해 주세요.",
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

function persistenceOf(metadata:unknown) {
  if (!metadata || typeof metadata !== "object" || !("persistence" in metadata)) return null;
  const value = metadata.persistence;
  if (!value || typeof value !== "object" || !("status" in value)) return null;
  return value;
}

export function useAdminAssistantChat() {
  const [transport] = useState(() =>
    new DefaultChatTransport<UIMessage>({
      api: "/api/admin/assistant",
      credentials: "same-origin",
      prepareSendMessagesRequest: ({ body, messages }) => {
        let token: string | undefined;
        for (const message of [...messages].reverse()) {
          if (message.role !== "assistant") continue;
          const metadata = message.metadata;
          if (!metadata || typeof metadata !== "object" || !("clientId" in metadata) || metadata.clientId !== body?.clientId) continue;
          const p = persistenceOf(metadata);
          if ((p?.status === "saved" || p?.status === "review_required") && "conversationToken" in p && typeof p.conversationToken === "string") {token=p.conversationToken;break;}
        }
        return {body: {
          ...(token ? {conversationToken:token} : {}),
          clientId: body?.clientId,
          minimumRole: body?.minimumRole,
          messages: messages.map((message) => ({
            role: message.role,
            text: message.parts
              .map((part) => part.type === "text" ? part.text : "")
              .join(""),
          })),
        }};
      },
    }),
  );

  const chat = useChat({
    transport,
    onFinish: ({message}) => {
      const p=persistenceOf(message.metadata);
      if(p?.status === "not_saved") toast.add({type:"error",title:"답변은 완료되었지만 대화 저장을 확인하지 못했습니다.",description:"같은 답변을 다시 요청하지 말고 연결 상태를 확인해 주세요."});
      if(p?.status === "review_required") {
        if("intent" in p && p.intent === "review_overflow") toast.add({type:"warning",title:"전체 지식 비교 한도를 초과했습니다.",description:"입력 원문과 대화가 검토 대상으로 저장되었습니다. 학습 분류 및 승인된 정보 변경은 하지 않았습니다."});
        else toast.add({type:"warning",title:"학습 정보에 관리자 검토가 필요합니다.",description:"대화와 검토 요청은 저장되었지만 승인된 정보에는 반영되지 않았습니다."});
      }
    },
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
