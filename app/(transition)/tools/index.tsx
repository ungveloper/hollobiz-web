"use client";

import CommonFooter from "@/app/_components/common-footer";
import ToolsAssistantIntro from "@/app/_components/tools-assistant-intro";
import ToolsAssistantThread from "@/app/_components/tools-assistant-thread";
import ToolsInner from "@/app/_components/tools-inner";
import type { ReactNode } from "react";
import { useState } from "react";

export default function Tools(): ReactNode {
  const [initialMessage, setInitialMessage] = useState<string | null>("ㅁㄴㅇ");

  return (
    <>
      <ToolsInner>
        {initialMessage === null ? (
          // 인트로 섹션 (tools-assistant-intro)
          <ToolsAssistantIntro onSubmit={setInitialMessage} />
        ) : (
          // 쓰레드 섹션 (tools-assistant-thread)
          <ToolsAssistantThread initialMessage={initialMessage} />
        )}
      </ToolsInner>

      <CommonFooter />
    </>
  );
}
