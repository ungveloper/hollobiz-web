"use client";

import { Label } from "@/app/_shadcn/components/ui/label";
import {
  IMAGE_OUTPUT_OPTIONS,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import type { ReactNode } from "react";
import { useId } from "react";

const nativeField =
  "h-9 w-full min-w-0 rounded-md border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50";

// 저장 형식과 화질(JPG·WebP만) 선택
export default function ToolsImageOutput({
  type,
  quality,
  onTypeChange,
  onQualityChange,
  disabled = false,
}: {
  type: ImageOutputType;
  quality: number;
  onTypeChange: (type: ImageOutputType) => void;
  onQualityChange: (quality: number) => void;
  disabled?: boolean;
}): ReactNode {
  const typeId = useId();
  const qualityId = useId();
  const lossy = type !== "image/png";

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
