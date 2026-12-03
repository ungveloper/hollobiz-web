"use client";

import ToolsAssistantThreadMarkdown from "@/app/_components/tools-assistant-thread-markdown";
import ToolsAssistantThreadReasoning from "@/app/_components/tools-assistant-thread-reasoning";
import { Bubble, BubbleContent } from "@/app/_shadcn/components/ui/bubble";
import { Button } from "@/app/_shadcn/components/ui/button";
import {
  Message,
  MessageContent,
  MessageFooter,
} from "@/app/_shadcn/components/ui/message";
import { toast } from "@/app/_shadcn/components/ui/toast";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/app/_shadcn/components/ui/tooltip";
import type { ReasoningUIPart } from "ai";
import {
  CheckIcon,
  CopyIcon,
  PencilIcon,
  RefreshCcwIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
} from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useEffect, useState } from "react";

// 개별 메시지
export default function ToolsAssistantThreadMessage({
  message,
  isStreaming,
  canRetry,
  onEdit,
  onRetry,
}: {
  message: {
    id: string;
    role: "user" | "assistant";
    content: string;
    reasoning: ReasoningUIPart[];
  };
  isStreaming: boolean;
  canRetry: boolean;
  onEdit: (message: string) => void;
  onRetry: (id: string) => void;
}): ReactNode {
  const [copied, setCopied] = useState(false);

  const [feedback, setFeedback] = useState<"like" | "dislike" | null>(null);

  // 사용자 피드백
  const handleFeedback = (value: "like" | "dislike") => {
    const nextFeedback = feedback === value ? null : value;

    setFeedback(nextFeedback);

    if (nextFeedback === null) {
      toast.add({
        type: "info",
        title: "피드백을 취소했습니다.",
      });

      return;
    }

    toast.add({
      type: "success",
      title: "피드백을 반영했습니다.",
      description: "의견을 남겨주셔서 감사합니다.",
    });
  };

  // 복사 상태 초기화
  useEffect(() => {
    if (!copied) return;

    const timeout = setTimeout(() => {
      setCopied(false);
    }, 2000);

    return () => clearTimeout(timeout);
  }, [copied]);

  // 메시지 복사
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);

      toast.add({
        type: "success",
        title: "클립보드에 복사했습니다.",
      });
    } catch (error) {
      console.error("Failed to copy message:", error);

      toast.add({
        type: "error",
        title: "메시지를 복사하지 못했습니다.",
        description: "다시 시도해 주세요.",
      });
    }
  };

  // 사용자 메시지
  if (message.role === "user") {
    return (
      <Message align="end" className={`text-base`}>
        <MessageContent className={`gap-2`}>
          <Bubble align="end" variant="muted">
            <BubbleContent
              className={`rounded-3xl py-2.5 text-base [button,a]:focus-visible:ring-ring/30`}
            >
              <span className={`whitespace-pre-wrap`}>{message.content}</span>
            </BubbleContent>
          </Bubble>

          <MessageFooter>
            <MessageAction
              label={copied ? "Copied" : "Copy"}
              onClick={handleCopy}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </MessageAction>

            <MessageAction label="Edit" onClick={() => onEdit(message.content)}>
              <PencilIcon />
            </MessageAction>
          </MessageFooter>
        </MessageContent>
      </Message>
    );
  }

  // AI 응답 메시지
  return (
    <Message className={`text-base`}>
      <MessageContent className={`gap-2`}>
        <div className={`flex w-full min-w-0 flex-col gap-4`}>
          {message.reasoning.map((part, index) => (
            <ToolsAssistantThreadReasoning
              key={index}
              text={part.text}
              isThinking={
                isStreaming &&
                (part.state === "streaming" ||
                  (index === message.reasoning.length - 1 &&
                    !message.content.trim()))
              }
            />
          ))}

          {message.content && (
            <ToolsAssistantThreadMarkdown isStreaming={isStreaming}>
              {message.content}
            </ToolsAssistantThreadMarkdown>
          )}
        </div>

        {!isStreaming && (
          <MessageFooter className={`px-0`}>
            <MessageAction
              label={copied ? "Copied" : "Copy"}
              onClick={handleCopy}
            >
              {copied ? <CheckIcon /> : <CopyIcon />}
            </MessageAction>

            <MessageAction
              label="Good response"
              aria-pressed={feedback === "like"}
              onClick={() => handleFeedback("like")}
            >
              <ThumbsUpIcon
                className={feedback === "like" ? "fill-current" : undefined}
              />
            </MessageAction>

            <MessageAction
              label="Bad response"
              aria-pressed={feedback === "dislike"}
              onClick={() => handleFeedback("dislike")}
            >
              <ThumbsDownIcon
                className={feedback === "dislike" ? "fill-current" : undefined}
              />
            </MessageAction>

            <MessageAction
              label="Retry"
              disabled={!canRetry}
              onClick={() => {
                setFeedback(null);
                setCopied(false);
                onRetry(message.id);
              }}
            >
              <RefreshCcwIcon />
            </MessageAction>
          </MessageFooter>
        )}
      </MessageContent>
    </Message>
  );
}

// 메시지 액션 버튼
function MessageAction({
  label,
  children,
  ...props
}: ComponentProps<typeof Button> & {
  label: string;
}): ReactNode {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            className={`size-7 rounded-2xl focus-visible:ring-ring/30`}
            {...props}
          >
            {children}
          </Button>
        }
      />

      <TooltipContent>
        <p>{label}</p>
      </TooltipContent>
    </Tooltip>
  );
}
