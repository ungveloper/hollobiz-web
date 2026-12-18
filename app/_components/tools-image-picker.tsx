"use client";

import { Button } from "@/app/_shadcn/components/ui/button";
import { IMAGE_INPUT_TYPES } from "@/app/_lib/image-tools";
import { cn } from "cn";
import { ImageUp } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useRef, useState } from "react";

// 이미지 선택(클릭·끌어놓기·붙여넣기 없이 단순하게). 파일은 서버로 보내지 않는다.
export default function ToolsImagePicker({
  onSelect,
  disabled = false,
}: {
  onSelect: (file: File) => void;
  disabled?: boolean;
}): ReactNode {
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (file) onSelect(file);
  };

  return (
    <div
      data-slot="tools-image-picker"
      onDragOver={(event) => {
        event.preventDefault();
        if (!disabled) setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (!disabled) pick(event.dataTransfer.files);
      }}
      className={cn(
        "flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed px-4 py-12 text-center transition-colors",
        dragging ? "border-primary bg-muted" : "border-border",
      )}
    >
      <ImageUp className="size-8 text-muted-foreground" aria-hidden />
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium">이미지를 끌어다 놓거나 선택해 주세요</p>
        <p className="text-xs text-muted-foreground">
          PNG, JPG, WebP, GIF · 30MB 이하 · 이미지는 서버로 전송되지 않고 이 브라우저 안에서만 처리됩니다.
        </p>
      </div>
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        accept={IMAGE_INPUT_TYPES.join(",")}
        className="sr-only"
        disabled={disabled}
        onChange={(event) => {
          pick(event.target.files);
          event.target.value = "";
        }}
      />
      <Button
        type="button"
        variant="outline"
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        이미지 선택
      </Button>
    </div>
  );
}
