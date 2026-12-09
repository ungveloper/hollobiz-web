"use client";

import { toast } from "@/app/_shadcn/components/ui/toast";
import { useChat } from "@ai-sdk/react";
import { createChat } from "@shadcn/helpers/ai-sdk";
import { useState } from "react";

// UI 검증용 응답. 실제 분석, 학습, 저장은 수행하지 않는다.
const PREVIEW_REPLY = `**AI 학습 화면 테스트**

현재는 채팅 UI를 확인하는 단계입니다.

입력하신 메시지는 이 화면의 임시 대화 상태에서만 표시됩니다. 실제 AI 분석, 학습 데이터 저장 및 변경 승인은 아직 연결되지 않았습니다.`;

export function useAdminAssistantChat() {
  const [transport] = useState(() =>
    createChat().transport({
      delayMs: 20,
      fallback: ({ writer }) => {
        writer.sleep(300);
        writer.text(PREVIEW_REPLY);
      },
    }),
  );

  return useChat({
    transport,
    onError: (error) => {
      console.error("Failed to generate admin preview response:", error);

      toast.add({
        type: "error",
        title: "답변을 생성하지 못했습니다.",
        description: "잠시 후 다시 시도해 주세요.",
      });
    },
  });
}
