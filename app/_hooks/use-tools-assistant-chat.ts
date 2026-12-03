"use client";

import { toast } from "@/app/_shadcn/components/ui/toast";
import { useChat } from "@ai-sdk/react";
import { createChat } from "@shadcn/helpers/ai-sdk";
import { useState } from "react";

// 임시 AI 응답 데이터
const DUMMY_REPLY = `안녕하세요! 무엇을 도와드릴까요?

현재 Hollobiz Assistant에서 다음과 같은 기능을 이용할 수 있습니다.

### 주요 기능

- **에셋 검색**: 이미지, 영상 및 업무 자료 검색
- **에셋 관리**: 디지털 자산 분류 및 관리
- **콘텐츠 제작**: 마케팅 콘텐츠 및 문서 작성
- **데이터 분석**: 업무 데이터 분석 및 요약

### 사용 방법

원하는 기능이나 필요한 자료를 자연스럽게 입력해 주세요.

예를 들어 다음과 같은 요청이 가능합니다.

\`\`\`text
지난달 제작한 마케팅 이미지를 찾아줘.
\`\`\`

입력하신 내용을 바탕으로 관련 기능을 안내해 드리겠습니다.`;

// Intro와 Thread가 공유하는 채팅 상태
export function useToolsAssistantChat() {
  const [transport] = useState(() =>
    createChat().transport({
      delayMs: 20,
      fallback: ({ writer }) => {
        writer.reasoning(
          "요청하신 내용을 확인하고 적절한 답변을 준비하고 있습니다.",
        );

        writer.sleep(2500);

        writer.text(DUMMY_REPLY);
      },
    }),
  );

  return useChat({
    transport,
    onError: (error) => {
      console.error("Failed to generate response:", error);

      toast.add({
        type: "error",
        title: "답변을 생성하지 못했습니다.",
        description: "잠시 후 다시 시도해 주세요.",
      });
    },
  });
}
