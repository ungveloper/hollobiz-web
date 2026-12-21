"use client";

import ToolsDonePanel from "@/app/_components/tools-done-panel";
import ToolsImageOutput from "@/app/_components/tools-image-output";
import ToolsImagePicker from "@/app/_components/tools-image-picker";
import ToolsStepFrame from "@/app/_components/tools-step-frame";
import { useImageFile } from "@/app/_hooks/use-image-file";
import {
  estimatedOrRender,
  imageKey,
  useOutputEstimates,
} from "@/app/_hooks/use-output-estimates";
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
import { ArrowLeft, ArrowRight, Download } from "lucide-react";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

const HREF = "/tools/image-crop";
const TOTAL_STEPS = 4;

const HANDLES: readonly { handle: CropHandle; large: string }[] = [
  { handle: "nw", large: "-left-3 -top-3" },
  { handle: "ne", large: "-right-3 -top-3" },
  { handle: "sw", large: "-bottom-3 -left-3" },
  { handle: "se", large: "-bottom-3 -right-3" },
];
const HANDLE_CURSOR: Record<CropHandle, string> = {
  nw: "cursor-nwse-resize",
  se: "cursor-nwse-resize",
  ne: "cursor-nesw-resize",
  sw: "cursor-nesw-resize",
};

type Drag = {
  pointerId: number;
  mode: "move" | CropHandle;
  startX: number;
  startY: number;
  start: CropRect;
  scale: number; // 화면 1px당 원본 px
};

export default function ToolsImageCrop(): ReactNode {
  const [aspect, setAspect] = useState<number | null>(null);
  const [step, setStep] = useState(1);
  const [crop, setCrop] = useState<CropRect | null>(null);
  const [type, setType] = useState<ImageOutputType>("image/png");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<File | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  // 새 이미지: 영역·형식을 초기화하고 다음 단계로
  const { image, error, loading, select, clear, setError } = useImageFile(
    (loaded) => {
      setCrop(initialCrop(loaded.width, loaded.height, aspect));
      setType(defaultOutputType(loaded.file.type));
      setSaved(null);
      setStep(2);
    },
  );

  // 미리보기 캔버스는 단계·방식이 바뀌어 다시 나타날 때마다 그린다
  const showEditor = image !== null && step === 2;
  useEffect(() => {
    if (showEditor && image && canvasRef.current) {
      drawPreview(canvasRef.current, image.bitmap);
    }
  }, [showEditor, image]);

  const changeAspect = (value: number | null) => {
    setAspect(value);
    setSaved(null);
    if (image) setCrop(initialCrop(image.width, image.height, value));
  };

  const restart = () => {
    clear();
    setSaved(null);
    setStep(1);
  };

  const beginDrag = (
    event: ReactPointerEvent<HTMLElement>,
    dragMode: Drag["mode"],
  ) => {
    if (!image || !crop || !frameRef.current || saving) return;
    event.preventDefault();
    event.stopPropagation();
    const rect = frameRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    frameRef.current.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      mode: dragMode,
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
    setSaved(null);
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
    const delta = (
      {
        ArrowLeft: [-1, 0],
        ArrowRight: [1, 0],
        ArrowUp: [0, -1],
        ArrowDown: [0, 1],
      } as Record<string, [number, number]>
    )[event.key];
    if (!delta) return;
    event.preventDefault();
    const px = event.shiftKey ? 10 : 1;
    setSaved(null);
    setCrop(moveCrop(crop, delta[0] * px, delta[1] * px, image.width, image.height));
  };

  // 저장 형식 단계에서 형식별 예상 용량(실제로 만든 파일)을 계산한다
  const render = (target: ImageOutputType) =>
    image && crop
      ? renderImage(image.bitmap, crop, crop.width, crop.height, target)
      : Promise.resolve(null);
  const estimates = useOutputEstimates(
    image && crop && step === 3
      ? `${imageKey(image)}|${crop.x},${crop.y},${crop.width},${crop.height}`
      : null,
    render,
    type,
  );

  const save = async () => {
    if (!image || !crop) return;
    setSaving(true);
    setError(null);
    try {
      const blob = await estimatedOrRender(estimates, type, render);
      if (!blob) {
        setError("이 브라우저에서는 이 형식으로 저장할 수 없어요. 다른 형식을 골라 주세요.");
        return;
      }
      const name = outputFileName(image.file.name, "crop", type);
      downloadBlob(blob, name);
      setSaved(new File([blob], name, { type }));
      setStep(4);
    } catch {
      setError("저장하지 못했어요. 한 번 더 눌러 주세요.");
    } finally {
      setSaving(false);
    }
  };

  const errorBox = error && (
    <Alert variant="destructive">
      <AlertDescription>{error}</AlertDescription>
    </Alert>
  );

  const picker = (
    <div className="relative">
      <ToolsImagePicker
        onSelect={(file) => void select(file)}
        disabled={loading}
      />
      {loading && (
        <div
          className="absolute inset-0 flex items-center justify-center rounded-lg bg-background/70"
          aria-busy="true"
        >
          <Spinner />
        </div>
      )}
    </div>
  );

  const aspectButtons = (
    <div className="flex flex-wrap gap-2" role="group" aria-label="자르기 비율">
      {CROP_ASPECTS.map((option) => (
        <Button
          key={option.label}
          type="button"
          size="lg"
          className="h-11 min-w-14 text-base"
          variant={aspect === option.value ? "default" : "outline"}
          aria-pressed={aspect === option.value}
          disabled={saving}
          onClick={() => changeAspect(option.value)}
        >
          {option.label}
        </Button>
      ))}
    </div>
  );

  const editor = image && (
    <div className="flex flex-col gap-3">
      <div className="flex justify-center overflow-hidden rounded-lg bg-muted p-3">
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
                left: `${(crop.x / image.width) * 100}%`,
                top: `${(crop.y / image.height) * 100}%`,
                width: `${(crop.width / image.width) * 100}%`,
                height: `${(crop.height / image.height) * 100}%`,
              }}
            >
              {HANDLES.map(({ handle, large }) => (
                <span
                  key={handle}
                  aria-hidden
                  onPointerDown={(event) => beginDrag(event, handle)}
                  className={cn(
                    "absolute rounded-full border-2 border-white bg-primary",
                    HANDLE_CURSOR[handle],
                    `size-6 ${large}`,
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
    </div>
  );

  const donePanel = saved && (
    <ToolsDonePanel
      currentHref={HREF}
      message={`${saved.name} 파일로 저장했어요.`}
      result={saved}
      onSaveAgain={() => void save()}
      onRestart={restart}
    />
  );

  const current = image ? step : 1;
  const back = (
    <Button
      type="button"
      size="lg"
      variant="ghost"
      className="h-12 text-base"
      disabled={saving}
      onClick={() => (current === 2 ? restart() : setStep(current - 1))}
    >
      <ArrowLeft data-icon="inline-start" />
      {current === 2 ? "다른 사진 고르기" : "이전으로"}
    </Button>
  );

  return (
    <div className="flex flex-col gap-4">
      {errorBox}

      {current === 1 && (
        <ToolsStepFrame
          step={1}
          total={TOTAL_STEPS}
          title="어떤 사진을 자를까요?"
          hint="자르고 싶은 사진을 하나 골라 주세요."
        >
          {picker}
        </ToolsStepFrame>
      )}

      {current === 2 && image && (
        <ToolsStepFrame
          step={2}
          total={TOTAL_STEPS}
          title="남길 부분을 정해 주세요"
          hint="네모 상자를 끌어서 옮기고, 모서리의 동그라미를 끌면 크기가 바뀌어요. 정사각형이 필요하면 1:1을 눌러 주세요."
          footer={
            <>
              {back}
              <Button
                type="button"
                size="lg"
                className="h-12 px-6 text-base"
                disabled={!crop}
                onClick={() => setStep(3)}
              >
                이대로 할게요
                <ArrowRight data-icon="inline-end" />
              </Button>
            </>
          }
        >
          {aspectButtons}
          {editor}
        </ToolsStepFrame>
      )}

      {current === 3 && image && (
        <ToolsStepFrame
          step={3}
          total={TOTAL_STEPS}
          title="어떤 파일로 저장할까요?"
          hint="잘 모르시겠다면 그대로 두고 저장하기를 눌러 주세요."
          footer={
            <>
              {back}
              <Button
                type="button"
                size="lg"
                className="h-12 px-6 text-base"
                disabled={saving || !crop}
                onClick={() => void save()}
              >
                {saving ? <Spinner /> : <Download data-icon="inline-start" />}
                저장하기
              </Button>
            </>
          }
        >
          <ToolsImageOutput
            type={type}
            onTypeChange={setType}
            disabled={saving}
            estimates={estimates}
            originalBytes={image.file.size}
          />
        </ToolsStepFrame>
      )}

      {current === 4 && saved && (
        <ToolsStepFrame step={4} total={TOTAL_STEPS} title="다 됐어요!">
          {donePanel}
        </ToolsStepFrame>
      )}
    </div>
  );
}
