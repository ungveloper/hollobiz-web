"use client";

import ToolsDonePanel from "@/app/_components/tools-done-panel";
import ToolsImageOutput from "@/app/_components/tools-image-output";
import ToolsImagePicker from "@/app/_components/tools-image-picker";
import ToolsStepFrame from "@/app/_components/tools-step-frame";
import { useImageFile } from "@/app/_hooks/use-image-file";
import { useToolsMode } from "@/app/_hooks/use-tools-mode";
import {
  downloadBlob,
  drawPreview,
  renderImage,
} from "@/app/_lib/image-canvas";
import {
  checkResize,
  defaultOutputType,
  linkedSize,
  outputFileName,
  parseSide,
  percentSize,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { ArrowLeft, ArrowRight, Download } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

const HREF = "/tools/image-resize";
const TOTAL_STEPS = 4;
const PERCENTS = [25, 50, 75, 100, 150, 200] as const;

export default function ToolsImageResize(): ReactNode {
  const mode = useToolsMode();
  const guided = mode !== "all";
  const [step, setStep] = useState(1);
  const [widthText, setWidthText] = useState("");
  const [heightText, setHeightText] = useState("");
  const [keepRatio, setKeepRatio] = useState(true);
  const [type, setType] = useState<ImageOutputType>("image/png");
  const [quality, setQuality] = useState(0.92);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<File | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const widthId = useId();
  const heightId = useId();
  const ratioId = useId();

  // 새 이미지: 크기·형식을 초기화하고 다음 단계로
  const { image, error, loading, select, clear, setError } = useImageFile(
    (loaded) => {
      setWidthText(String(loaded.width));
      setHeightText(String(loaded.height));
      setType(defaultOutputType(loaded.file.type));
      setSaved(null);
      setStep(2);
    },
  );

  const setSize = (size: { width: number; height: number }) => {
    setWidthText(String(size.width));
    setHeightText(String(size.height));
    setSaved(null);
  };

  // 미리보기는 단계·방식이 바뀌어 다시 나타날 때마다 그린다
  const showPreview = image !== null && (!guided || step === 2);
  useEffect(() => {
    if (showPreview && image && canvasRef.current) {
      drawPreview(canvasRef.current, image.bitmap);
    }
  }, [showPreview, image, guided]);

  const restart = () => {
    clear();
    setSaved(null);
    setStep(1);
  };

  const changeSide = (side: "width" | "height", text: string) => {
    setSaved(null);
    if (side === "width") setWidthText(text);
    else setHeightText(text);
    if (!keepRatio || !image) return;
    const value = parseSide(text);
    if (value === null || value < 1) return;
    const size = linkedSize(image.width, image.height, side, value);
    if (side === "width") setHeightText(String(size.height));
    else setWidthText(String(size.width));
  };

  const width = parseSide(widthText);
  const height = parseSide(heightText);
  const check =
    width === null || height === null
      ? ({ ok: false, message: "가로와 세로를 1 이상의 숫자로 넣어 주세요." } as const)
      : checkResize(width, height);

  const save = async () => {
    if (!image || !check.ok) return;
    setSaving(true);
    setError(null);
    try {
      const blob = await renderImage(
        image.bitmap,
        { x: 0, y: 0, width: image.width, height: image.height },
        check.width,
        check.height,
        type,
        quality,
      );
      if (!blob) {
        setError("이 브라우저에서는 이 형식으로 저장할 수 없어요. 다른 형식을 골라 주세요.");
        return;
      }
      const name = outputFileName(image.file.name, `${check.width}x${check.height}`, type);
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
        large={guided}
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

  const preview = image && (
    <div className="flex flex-col gap-3">
      <div className="flex justify-center rounded-lg bg-muted p-2">
        <canvas
          ref={canvasRef}
          className="block h-auto max-h-[40dvh] w-auto max-w-full"
          aria-label="크기를 바꿀 이미지 미리보기"
        />
      </div>
      <p className="text-sm text-muted-foreground">
        지금 크기 {image.width} × {image.height}px
      </p>
    </div>
  );

  const sizeFields = image && (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="비율로 조절">
        {PERCENTS.map((percent) => {
          const size = percentSize(image.width, image.height, percent);
          const active = width === size.width && height === size.height;
          return (
            <Button
              key={percent}
              type="button"
              size={guided ? "lg" : "sm"}
              className={guided ? "h-11 min-w-16 text-base" : undefined}
              variant={active ? "default" : "outline"}
              aria-pressed={active}
              disabled={saving}
              onClick={() => setSize(size)}
            >
              {percent}%
            </Button>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={widthId} className={guided ? "text-base" : undefined}>
            가로(px)
          </Label>
          <Input
            id={widthId}
            inputMode="numeric"
            value={widthText}
            disabled={saving}
            className={guided ? "h-12 text-lg" : undefined}
            aria-invalid={width === null || !check.ok}
            onChange={(event) => changeSide("width", event.target.value)}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <Label htmlFor={heightId} className={guided ? "text-base" : undefined}>
            세로(px)
          </Label>
          <Input
            id={heightId}
            inputMode="numeric"
            value={heightText}
            disabled={saving}
            className={guided ? "h-12 text-lg" : undefined}
            aria-invalid={height === null || !check.ok}
            onChange={(event) => changeSide("height", event.target.value)}
          />
        </div>
      </div>

      <label htmlFor={ratioId} className={`flex items-center gap-2 ${guided ? "text-base" : "text-sm"}`}>
        <input
          id={ratioId}
          type="checkbox"
          checked={keepRatio}
          disabled={saving}
          onChange={(event) => {
            setKeepRatio(event.target.checked);
            if (event.target.checked && width !== null && width >= 1) {
              setSize(linkedSize(image.width, image.height, "width", width));
            }
          }}
          className={guided ? "size-5 accent-primary" : "size-4 accent-primary"}
        />
        원본 비율 유지 (사진이 찌그러지지 않아요)
      </label>

      {!check.ok && (
        <p className="text-sm text-destructive" role="status">
          {check.message}
        </p>
      )}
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

  /* ---------- 한 화면에서 모두 보기 ---------- */
  if (!guided) {
    return (
      <div className="flex flex-col gap-4">
        {errorBox}
        {!image && picker}
        {image && (
          <>
            {preview}
            {sizeFields}
            <ToolsImageOutput
              type={type}
              quality={quality}
              onTypeChange={(value) => {
                setType(value);
                setSaved(null);
              }}
              onQualityChange={setQuality}
              disabled={saving}
            />
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void save()} disabled={saving || !check.ok}>
                {saving ? <Spinner /> : <Download />}
                크기 바꾼 이미지 저장
              </Button>
              <Button type="button" variant="ghost" disabled={saving} onClick={restart}>
                다른 이미지 선택
              </Button>
            </div>
            {donePanel}
          </>
        )}
      </div>
    );
  }

  /* ---------- 차근차근 하나씩 ---------- */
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
          title="어떤 사진의 크기를 바꿀까요?"
          hint="크기를 바꾸고 싶은 사진을 하나 골라 주세요."
        >
          {picker}
        </ToolsStepFrame>
      )}

      {current === 2 && image && (
        <ToolsStepFrame
          step={2}
          total={TOTAL_STEPS}
          title="얼마나 바꿀까요?"
          hint="50%를 누르면 절반 크기가 돼요. 원하는 숫자가 있다면 가로나 세로에 직접 넣어 주세요."
          footer={
            <>
              {back}
              <Button
                type="button"
                size="lg"
                className="h-12 px-6 text-base"
                disabled={!check.ok}
                onClick={() => setStep(3)}
              >
                이대로 할게요
                <ArrowRight data-icon="inline-end" />
              </Button>
            </>
          }
        >
          {preview}
          {sizeFields}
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
                disabled={saving || !check.ok}
                onClick={() => void save()}
              >
                {saving ? <Spinner /> : <Download data-icon="inline-start" />}
                저장하기
              </Button>
            </>
          }
        >
          <ToolsImageOutput
            variant="cards"
            type={type}
            quality={quality}
            onTypeChange={setType}
            onQualityChange={setQuality}
            disabled={saving}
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
