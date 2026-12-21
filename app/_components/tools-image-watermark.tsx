"use client";

import ToolsDonePanel from "@/app/_components/tools-done-panel";
import ToolsImageOutput from "@/app/_components/tools-image-output";
import ToolsImagePicker from "@/app/_components/tools-image-picker";
import ToolsStepFrame from "@/app/_components/tools-step-frame";
import { useImageFile } from "@/app/_hooks/use-image-file";
import {
  downloadBlob,
  drawWatermarkPreview,
  renderWatermark,
} from "@/app/_lib/image-canvas";
import {
  cleanWatermarkText,
  defaultOutputType,
  outputFileName,
  WATERMARK_COLORS,
  WATERMARK_DEFAULTS,
  WATERMARK_MAX_LENGTH,
  WATERMARK_POSITIONS,
  WATERMARK_SIZES,
  WATERMARK_STRENGTHS,
  type ImageOutputType,
  type WatermarkOptions,
} from "@/app/_lib/image-tools";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Label } from "@/app/_shadcn/components/ui/label";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { ArrowLeft, ArrowRight, Download } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

const HREF = "/tools/image-watermark";
const TOTAL_STEPS = 5;

type Look = Omit<WatermarkOptions, "text">;

// 큰 버튼 여러 개 중 하나를 고르는 묶음
function ChoiceGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  disabled,
}: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  disabled?: boolean;
}): ReactNode {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-base font-medium">{label}</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label={label}>
        {options.map((option) => {
          const active = option.value === value;
          return (
            <Button
              key={option.value}
              type="button"
              size="lg"
              className="h-11 text-base"
              variant={active ? "default" : "outline"}
              aria-pressed={active}
              disabled={disabled}
              onClick={() => onChange(option.value)}
            >
              {option.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

export default function ToolsImageWatermark(): ReactNode {
  const [step, setStep] = useState(1);
  const [textInput, setTextInput] = useState("");
  const [look, setLook] = useState<Look>(WATERMARK_DEFAULTS);
  const [type, setType] = useState<ImageOutputType>("image/png");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<File | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textId = useId();

  // 새 이미지: 형식만 정하고 다음 단계로(넣을 글자와 모양은 다음 사진에도 그대로 쓴다)
  const { image, error, loading, select, clear, setError } = useImageFile((loaded) => {
    setType(defaultOutputType(loaded.file.type));
    setSaved(null);
    setStep(2);
  });

  const text = cleanWatermarkText(textInput);
  const options: WatermarkOptions = { ...look, text };

  // 미리보기는 2·3단계에서 글자나 모양이 바뀔 때마다 다시 그린다
  const showPreview = image !== null && (step === 2 || step === 3);
  const { position, size, color, strength } = look;
  useEffect(() => {
    if (showPreview && image && canvasRef.current) {
      drawWatermarkPreview(canvasRef.current, image.bitmap, {
        text,
        position,
        size,
        color,
        strength,
      });
    }
  }, [showPreview, image, step, text, position, size, color, strength]);

  const changeLook = (patch: Partial<Look>) => {
    setLook((prev) => ({ ...prev, ...patch }));
    setSaved(null);
  };

  const restart = () => {
    clear();
    setSaved(null);
    setStep(1);
  };

  const save = async () => {
    if (!image || !text) return;
    setSaving(true);
    setError(null);
    try {
      const blob = await renderWatermark(image.bitmap, options, type);
      if (!blob) {
        setError("이 브라우저에서는 이 형식으로 저장할 수 없어요. 다른 형식을 골라 주세요.");
        return;
      }
      const name = outputFileName(image.file.name, "mark", type);
      downloadBlob(blob, name);
      setSaved(new File([blob], name, { type }));
      setStep(5);
    } catch {
      setError("저장하지 못했어요. 한 번 더 눌러 주세요.");
    } finally {
      setSaving(false);
    }
  };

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

  const next = (to: number, disabled = false) => (
    <Button
      type="button"
      size="lg"
      className="h-12 px-6 text-base"
      disabled={disabled}
      onClick={() => setStep(to)}
    >
      이대로 할게요
      <ArrowRight data-icon="inline-end" />
    </Button>
  );

  const preview = (
    <div className="flex justify-center rounded-lg bg-muted p-2">
      <canvas
        ref={canvasRef}
        className="block h-auto max-h-[40dvh] w-auto max-w-full"
        aria-label="글자를 넣은 사진 미리보기"
      />
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {current === 1 && (
        <ToolsStepFrame
          step={1}
          total={TOTAL_STEPS}
          title="어떤 사진에 글자를 넣을까요?"
          hint="가게 이름이나 연락처를 넣어 두면 사진을 다른 곳에서 함부로 쓰기 어려워져요. 사진을 하나 골라 주세요."
        >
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
        </ToolsStepFrame>
      )}

      {current === 2 && image && (
        <ToolsStepFrame
          step={2}
          total={TOTAL_STEPS}
          title="어떤 글자를 넣을까요?"
          hint="예: 가게 이름, 인스타그램 주소, 전화번호. 입력하면 사진에 바로 보여요."
          footer={
            <>
              {back}
              {next(3, !text)}
            </>
          }
        >
          {preview}
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={textId} className="text-base">
              넣을 글자
            </Label>
            <Input
              id={textId}
              value={textInput}
              maxLength={WATERMARK_MAX_LENGTH * 2}
              placeholder="예: HOLLOBIZ 카페 010-1234-5678"
              className="h-12 text-lg"
              autoComplete="off"
              onChange={(event) => {
                setTextInput(event.target.value);
                setSaved(null);
              }}
            />
            <p className="text-sm text-muted-foreground">
              한 줄로 {WATERMARK_MAX_LENGTH}자까지 넣을 수 있어요.
            </p>
          </div>
        </ToolsStepFrame>
      )}

      {current === 3 && image && (
        <ToolsStepFrame
          step={3}
          total={TOTAL_STEPS}
          title="어디에 어떻게 넣을까요?"
          hint="처음 설정 그대로 써도 괜찮아요. 바꾸면 사진에 바로 보여요."
          footer={
            <>
              {back}
              {next(4)}
            </>
          }
        >
          {preview}
          <ChoiceGroup
            label="위치"
            options={WATERMARK_POSITIONS}
            value={look.position}
            onChange={(value) => changeLook({ position: value })}
          />
          <ChoiceGroup
            label="글자 크기"
            options={WATERMARK_SIZES}
            value={look.size}
            onChange={(value) => changeLook({ size: value })}
          />
          <ChoiceGroup
            label="글자 색"
            options={WATERMARK_COLORS}
            value={look.color}
            onChange={(value) => changeLook({ color: value })}
          />
          <ChoiceGroup
            label="진하기"
            options={WATERMARK_STRENGTHS}
            value={look.strength}
            onChange={(value) => changeLook({ strength: value })}
          />
        </ToolsStepFrame>
      )}

      {current === 4 && image && (
        <ToolsStepFrame
          step={4}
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
                disabled={saving || !text}
                onClick={() => void save()}
              >
                {saving ? <Spinner /> : <Download data-icon="inline-start" />}
                저장하기
              </Button>
            </>
          }
        >
          <ToolsImageOutput type={type} onTypeChange={setType} disabled={saving} />
        </ToolsStepFrame>
      )}

      {current === 5 && saved && (
        <ToolsStepFrame step={5} total={TOTAL_STEPS} title="다 됐어요!">
          <ToolsDonePanel
            currentHref={HREF}
            message={`${saved.name} 파일로 저장했어요.`}
            result={saved}
            onSaveAgain={() => void save()}
            onRestart={restart}
          />
        </ToolsStepFrame>
      )}
    </div>
  );
}
