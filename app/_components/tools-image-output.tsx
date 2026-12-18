"use client";

import { Label } from "@/app/_shadcn/components/ui/label";
import {
  IMAGE_OUTPUT_OPTIONS,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { cn } from "cn";
import type { ReactNode } from "react";
import { useId } from "react";

const nativeField =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

// 차근차근 화면에서 보여줄 쉬운 설명
const FRIENDLY: Record<ImageOutputType, { title: string; description: string }> = {
  "image/png": { title: "PNG", description: "선명하게 그대로 저장해요. 글자·로고·투명 배경에 좋아요." },
  "image/jpeg": { title: "JPG", description: "용량을 작게 저장해요. 일반 사진에 좋아요." },
  "image/webp": { title: "WebP", description: "용량을 가장 작게 저장해요. 홈페이지에 올릴 때 좋아요." },
};

// 저장 형식과 화질(JPG·WebP만) 선택. cards는 차근차근 화면용 큰 선택지.
export default function ToolsImageOutput({
  type,
  quality,
  onTypeChange,
  onQualityChange,
  disabled = false,
  variant = "compact",
}: {
  type: ImageOutputType;
  quality: number;
  onTypeChange: (type: ImageOutputType) => void;
  onQualityChange: (quality: number) => void;
  disabled?: boolean;
  variant?: "compact" | "cards";
}): ReactNode {
  const typeId = useId();
  const qualityId = useId();
  const lossy = type !== "image/png";

  if (variant === "cards") {
    return (
      <div role="radiogroup" aria-label="저장 형식" className="grid gap-3">
        {IMAGE_OUTPUT_OPTIONS.map((option) => {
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

  return (
    <div className="grid grid-cols-2 gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={typeId}>저장 형식</Label>
        <select
          id={typeId}
          value={type}
          disabled={disabled}
          onChange={(event) => onTypeChange(event.target.value as ImageOutputType)}
          className={nativeField}
        >
          {IMAGE_OUTPUT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={qualityId}>
          화질 {lossy ? `${Math.round(quality * 100)}%` : "(PNG는 무손실)"}
        </Label>
        <input
          id={qualityId}
          type="range"
          min={50}
          max={100}
          step={1}
          value={Math.round(quality * 100)}
          disabled={disabled || !lossy}
          onChange={(event) => onQualityChange(Number(event.target.value) / 100)}
          className="h-9 w-full accent-primary disabled:opacity-50"
        />
      </div>
    </div>
  );
}
