"use client";

import {
  IMAGE_OUTPUT_OPTIONS,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { cn } from "cn";
import type { ReactNode } from "react";

// 쉬운 설명과 함께 보여줄 저장 형식
const FRIENDLY: Record<ImageOutputType, { title: string; description: string }> = {
  "image/png": { title: "PNG", description: "선명하게 그대로 저장해요. 글자·로고·투명 배경에 좋아요." },
  "image/jpeg": { title: "JPG", description: "용량을 작게 저장해요. 일반 사진에 좋아요." },
  "image/webp": { title: "WebP", description: "용량을 가장 작게 저장해요. 홈페이지에 올릴 때 좋아요." },
};

// 저장 형식 선택(큰 선택지). 화질은 기본값(92%)을 쓴다.
export default function ToolsImageOutput({
  type,
  onTypeChange,
  disabled = false,
  exclude,
}: {
  type: ImageOutputType;
  onTypeChange: (type: ImageOutputType) => void;
  disabled?: boolean;
  exclude?: string; // 이 형식은 선택지에서 뺀다(예: 형식 바꾸기에서 지금 형식)
}): ReactNode {
  return (
    <div role="radiogroup" aria-label="저장 형식" className="grid gap-3">
      {IMAGE_OUTPUT_OPTIONS.filter((option) => option.value !== exclude).map((option) => {
        const selected = option.value === type;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            disabled={disabled}
            onClick={() => onTypeChange(option.value)}
            className={cn(
              "flex flex-col gap-1 rounded-xl border-2 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
              selected ? "border-primary bg-muted" : "border-border hover:bg-muted",
            )}
          >
            <span className="text-base font-semibold">{FRIENDLY[option.value].title}</span>
            <span className="text-sm text-muted-foreground">{FRIENDLY[option.value].description}</span>
          </button>
        );
      })}
    </div>
  );
}
