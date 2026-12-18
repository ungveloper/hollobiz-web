"use client";

import { Button } from "@/app/_shadcn/components/ui/button";
import { IMAGE_INPUT_TYPES } from "@/app/_lib/image-tools";
import { cn } from "cn";
import { ImageUp } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useRef, useState } from "react";

// 이미지 선택(버튼 또는 끌어다 놓기). 파일은 서버로 보내지 않는다. large는 차근차근 화면용.
export default function ToolsImagePicker({
  onSelect,
  disabled = false,
  large = false,
}: {
  onSelect: (file: File) => void;
  disabled?: boolean;
  large?: boolean;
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
        <p className={large ? "text-base font-medium" : "text-sm font-medium"}>
          {large ? "아래 버튼을 눌러 사진을 골라 주세요" : "이미지를 끌어다 놓거나 선택해 주세요"}
        </p>
        <p className="text-xs text-muted-foreground">
          {large
            ? "컴퓨터에서는 사진을 여기로 끌어다 놓아도 돼요. 사진은 어디에도 올라가지 않고 지금 쓰시는 브라우저 안에서만 처리돼요."
            : "PNG, JPG, WebP, GIF · 30MB 이하 · 이미지는 서버로 전송되지 않고 이 브라우저 안에서만 처리됩니다."}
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
        variant={large ? "default" : "outline"}
        size={large ? "lg" : "default"}
        className={large ? "h-12 px-6 text-base" : undefined}
        disabled={disabled}
        onClick={() => inputRef.current?.click()}
      >
        {large ? "사진 고르기" : "이미지 선택"}
      </Button>
    </div>
  );
}
