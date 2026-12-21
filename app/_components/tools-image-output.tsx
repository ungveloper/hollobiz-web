"use client";

import type { OutputEstimate, OutputEstimates } from "@/app/_hooks/use-output-estimates";
import {
  formatBytes,
  IMAGE_OUTPUT_OPTIONS,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { cn } from "cn";
import type { ReactNode } from "react";

// 쉬운 설명과 함께 보여줄 저장 형식
const FRIENDLY: Record<ImageOutputType, { title: string; description: string }> = {
  "image/png": { title: "PNG", description: "선명하게 그대로 저장해요. 글자·로고·투명 배경에 좋아요." },
  "image/jpeg": { title: "JPG", description: "용량을 작게 저장해요. 일반 사진에 좋아요." },
  "image/webp": { title: "WebP", description: "홈페이지·쇼핑몰에 올릴 때 좋아요. 보통 용량이 작아요." },
};

function EstimateSize({ estimate }: { estimate: OutputEstimate }): ReactNode {
  if (estimate === undefined) {
    return (
      <span
        className="flex items-center gap-1.5 text-sm text-muted-foreground"
        aria-busy="true"
      >
        <Spinner className="size-3.5" />
        용량 계산 중
      </span>
    );
  }
  if (estimate === "fail") {
    return (
      <span className="text-sm text-muted-foreground">
        이 브라우저에서는 저장할 수 없어요
      </span>
    );
  }
  return (
    <span className="text-sm font-medium">
      약 {formatBytes(estimate.blob.size)}
    </span>
  );
}

// 저장 형식 선택(큰 선택지). 화질은 기본값(92%)을 쓴다.
// estimates를 주면 형식마다 예상 용량을, originalBytes를 주면 원래 용량을 함께 보여준다.
export default function ToolsImageOutput({
  type,
  onTypeChange,
  disabled = false,
  exclude,
  estimates,
  originalBytes,
}: {
  type: ImageOutputType;
  onTypeChange: (type: ImageOutputType) => void;
  disabled?: boolean;
  exclude?: string; // 이 형식은 선택지에서 뺀다(예: 형식 바꾸기에서 지금 형식)
  estimates?: OutputEstimates;
  originalBytes?: number;
}): ReactNode {
  return (
    <div className="flex flex-col gap-3">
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
              <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <span className="text-base font-semibold">{FRIENDLY[option.value].title}</span>
                {estimates && <EstimateSize estimate={estimates[option.value]} />}
              </span>
              <span className="text-sm text-muted-foreground">{FRIENDLY[option.value].description}</span>
            </button>
          );
        })}
      </div>
      {originalBytes !== undefined && (
        <p className="text-sm text-muted-foreground">
          원래 사진은 {formatBytes(originalBytes)}예요. 예상 용량은 실제로 저장될 파일 크기예요.
        </p>
      )}
    </div>
  );
}
