"use client";

import ToolsImageOutput from "@/app/_components/tools-image-output";
import ToolsImagePicker from "@/app/_components/tools-image-picker";
import { useImageFile } from "@/app/_hooks/use-image-file";
import {
  downloadBlob,
  drawPreview,
  renderImage,
} from "@/app/_lib/image-canvas";
import {
  CROP_ASPECTS,
  defaultOutputType,
  initialCrop,
  moveCrop,
  outputFileName,
  resizeCrop,
  type CropHandle,
  type CropRect,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { cn } from "cn";
import { Download, RotateCcw } from "lucide-react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

const HANDLES: readonly { handle: CropHandle; className: string }[] = [
  { handle: "nw", className: "-left-2 -top-2 cursor-nwse-resize" },
  { handle: "ne", className: "-right-2 -top-2 cursor-nesw-resize" },
  { handle: "sw", className: "-bottom-2 -left-2 cursor-nesw-resize" },
  { handle: "se", className: "-bottom-2 -right-2 cursor-nwse-resize" },
];

type Drag = {
  pointerId: number;
  mode: "move" | CropHandle;
  startX: number;
  startY: number;
  start: CropRect;
  scale: number; // 화면 1px당 원본 px
};

export default function ToolsImageCrop(): ReactNode {
  const { image, error, loading, select, clear, setError } = useImageFile();
  const [aspect, setAspect] = useState<number | null>(null);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [type, setType] = useState<ImageOutputType>("image/png");
  const [quality, setQuality] = useState(0.92);
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  // 새 이미지: 미리보기를 그리고 영역·형식을 초기화
  useEffect(() => {
    if (!image || !canvasRef.current) return;
    drawPreview(canvasRef.current, image.bitmap);
    setCrop(initialCrop(image.width, image.height, aspect));
    setType(defaultOutputType(image.file.type));
    // aspect 변경은 아래 changeAspect에서 처리
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [image]);

  const changeAspect = (value: number | null) => {
    setAspect(value);
    if (image) setCrop(initialCrop(image.width, image.height, value));
  };

  const beginDrag = (
    event: ReactPointerEvent<HTMLElement>,
    mode: Drag["mode"],
  ) => {
    if (!image || !crop || !frameRef.current || saving) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = frameRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    frameRef.current.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      mode,
      startX: event.clientX,
      startY: event.clientY,
      start: crop,
      scale: image.width / rect.width,
    };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = drag.current;
    if (!current || !image || current.pointerId !== event.pointerId) return;
    const dx = (event.clientX - current.startX) * current.scale;
    const dy = (event.clientY - current.startY) * current.scale;
    setCrop(
      current.mode === "move"
        ? moveCrop(current.start, dx, dy, image.width, image.height)
        : resizeCrop(
            current.start,
            current.mode,
            dx,
            dy,
            aspect,
            image.width,
            image.height,
          ),
    );
  };

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    if (frameRef.current?.hasPointerCapture(event.pointerId)) {
      frameRef.current.releasePointerCapture(event.pointerId);
    }
  };

  // 방향키로 영역 이동(Shift는 10px)
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!image || !crop) return;
    const step = event.shiftKey ? 10 : 1;
    const move: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const delta = move[event.key];
    if (!delta) return;
    event.preventDefault();
    setCrop(moveCrop(crop, delta[0], delta[1], image.width, image.height));
  };

  const save = async () => {
    if (!image || !crop) return;
    setSaving(true);
    setError(null);
    try {
      const blob = await renderImage(
        image.bitmap,
        crop,
        crop.width,
        crop.height,
        type,
        quality,
      );
      if (!blob) {
        setError("이 브라우저에서는 선택한 형식으로 저장할 수 없습니다. 다른 형식을 선택해 주세요.");
        return;
      }
      downloadBlob(blob, outputFileName(image.file.name, "crop", type));
    } catch {
      setError("이미지를 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  };

  const percent = (value: number, total: number) => `${(value / total) * 100}%`;

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {!image && (
        <div className="relative">
          <ToolsImagePicker onSelect={(file) => void select(file)} disabled={loading} />
          {loading && (
            <div
              className="absolute inset-0 flex items-center justify-center rounded-lg bg-background/70"
              aria-busy="true"
            >
              <Spinner />
            </div>
          )}
        </div>
      )}

      {image && (
        <>
          <div className="flex flex-wrap gap-2" role="group" aria-label="자르기 비율">
            {CROP_ASPECTS.map((option) => (
              <Button
                key={option.label}
                type="button"
                size="sm"
                variant={aspect === option.value ? "default" : "outline"}
                aria-pressed={aspect === option.value}
                disabled={saving}
                onClick={() => changeAspect(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>

          <div className="flex justify-center overflow-hidden rounded-lg bg-muted p-2">
            <div
              ref={frameRef}
              className="relative touch-none select-none"
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              <canvas
                ref={canvasRef}
                className="block h-auto max-h-[60dvh] w-auto max-w-full"
                aria-label="자를 이미지 미리보기"
              />
              {crop && (
                <div
                  role="group"
                  aria-roledescription="자르기 영역"
                  tabIndex={0}
                  aria-label="자를 영역. 끌어서 옮기고 모서리로 크기를 바꿉니다. 방향키로 이동할 수 있습니다."
                  onKeyDown={onKeyDown}
                  onPointerDown={(event) => beginDrag(event, "move")}
                  className="absolute cursor-move border-2 border-white shadow-[0_0_0_9999px_rgb(0_0_0/0.5)] outline-none focus-visible:border-primary"
                  style={{
                    left: percent(crop.x, image.width),
                    top: percent(crop.y, image.height),
                    width: percent(crop.width, image.width),
                    height: percent(crop.height, image.height),
                  }}
                >
                  {HANDLES.map(({ handle, className }) => (
                    <span
                      key={handle}
                      aria-hidden
                      onPointerDown={(event) => beginDrag(event, handle)}
                      className={cn(
                        "absolute size-4 rounded-full border-2 border-white bg-primary",
                        className,
                      )}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          <p className="text-sm text-muted-foreground" aria-live="polite">
            원본 {image.width} × {image.height}px
            {crop && ` → 자른 크기 ${crop.width} × ${crop.height}px`}
          </p>

          <ToolsImageOutput
            type={type}
            quality={quality}
            onTypeChange={setType}
            onQualityChange={setQuality}
            disabled={saving}
          />

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void save()} disabled={saving || !crop}>
              {saving ? <Spinner /> : <Download />}
              자른 이미지 저장
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => changeAspect(aspect)}
            >
              <RotateCcw />
              영역 초기화
            </Button>
            <Button type="button" variant="ghost" disabled={saving} onClick={clear}>
              다른 이미지 선택
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
