"use client";

import ToolsAssistantThreadMarkdown from "@/app/_components/tools-assistant-thread-markdown";
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceLine,
  TraceTitle,
} from "@/app/_shadcn/components/ui/trace";
import type { ReactNode } from "react";
import { useState } from "react";

export default function ToolsAssistantThreadReasoning({
  text,
  isThinking,
}: {
  text: string;
  isThinking: boolean;
}): ReactNode {
  const [open, setOpen] = useState<boolean>();

  const line = (
    <TraceLine status={isThinking ? "running" : undefined}>
      <TraceTitle>{isThinking ? "생각 중" : "생각 완료"}</TraceTitle>
    </TraceLine>
  );

  return (
    <Trace>
      {text.length === 0 ? (
        line
      ) : (
        <TraceCollapsible open={open ?? isThinking} onOpenChange={setOpen}>
          <TraceCollapsibleTrigger>{line}</TraceCollapsibleTrigger>

          <TraceCollapsibleContent className={`whitespace-pre-wrap`}>
            <ToolsAssistantThreadMarkdown isStreaming={isThinking}>
              {text}
            </ToolsAssistantThreadMarkdown>
          </TraceCollapsibleContent>
        </TraceCollapsible>
      )}
    </Trace>
  );
}
