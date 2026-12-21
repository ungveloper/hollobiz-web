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
  drawOrientedPreview,
  renderOriented,
} from "@/app/_lib/image-canvas";
import {
  defaultOutputType,
  flipOrientation,
  isOrientationNone,
  normalizeOrientation,
  orientedSize,
  ORIENTATION_NONE,
  outputFileName,
  rotateOrientation,
  type ImageOrientation,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import {
  ArrowLeft,
  ArrowRight,
  Download,
  FlipHorizontal2,
  FlipVertical2,
  RotateCcw,
  RotateCw,
  Undo2,
} from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

const HREF = "/tools/image-rotate";
const TOTAL_STEPS = 4;

export default function ToolsImageRotate(): ReactNode {
  const [step, setStep] = useState(1);
  const [orientation, setOrientation] = useState<ImageOrientation>(ORIENTATION_NONE);
  const [type, setType] = useState<ImageOutputType>("image/png");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<File | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  // 새 이미지: 방향·형식을 초기화하고 다음 단계로
  const { image, error, loading, select, clear, setError } = useImageFile((loaded) => {
    setOrientation(ORIENTATION_NONE);
    setType(defaultOutputType(loaded.file.type));
    setSaved(null);
    setStep(2);
  });

  // 미리보기는 단계로 돌아오거나 방향을 바꿀 때마다 다시 그린다
  const showPreview = image !== null && step === 2;
  useEffect(() => {
    if (showPreview && image && canvasRef.current) {
      drawOrientedPreview(canvasRef.current, image.bitmap, orientation);
    }
  }, [showPreview, image, orientation]);

  const change = (next: ImageOrientation) => {
    setOrientation(normalizeOrientation(next));
    setSaved(null);
  };

  const restart = () => {
    clear();
    setSaved(null);
    setStep(1);
  };

  // 저장 형식 단계에서 형식별 예상 용량(실제로 만든 파일)을 계산한다
  const render = (target: ImageOutputType) =>
    image ? renderOriented(image.bitmap, orientation, target) : Promise.resolve(null);
  const estimates = useOutputEstimates(
    image && step === 3
      ? `${imageKey(image)}|${orientation.turns}${orientation.flipX ? "x" : ""}${orientation.flipY ? "y" : ""}`
      : null,
    render,
    type,
  );

  const save = async () => {
    if (!image) return;
    setSaving(true);
    setError(null);
    try {
      const blob = await estimatedOrRender(estimates, type, render);
      if (!blob) {
        setError("이 브라우저에서는 이 형식으로 저장할 수 없어요. 다른 형식을 골라 주세요.");
        return;
      }
      const name = outputFileName(image.file.name, "rotated", type);
      downloadBlob(blob, name);
      setSaved(new File([blob], name, { type }));
      setStep(4);
    } catch {
      setError("저장하지 못했어요. 한 번 더 눌러 주세요.");
    } finally {
      setSaving(false);
    }
  };

  const current = image ? step : 1;
  const unchanged = isOrientationNone(orientation);
  const size = image ? orientedSize(image.width, image.height, orientation) : null;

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

  const actions = [
    { label: "왼쪽으로 돌리기", icon: RotateCcw, run: () => change(rotateOrientation(orientation, "left")) },
    { label: "오른쪽으로 돌리기", icon: RotateCw, run: () => change(rotateOrientation(orientation, "right")) },
    { label: "좌우 뒤집기", icon: FlipVertical2, run: () => change(flipOrientation(orientation, "horizontal")) },
    { label: "위아래 뒤집기", icon: FlipHorizontal2, run: () => change(flipOrientation(orientation, "vertical")) },
  ];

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
          title="어떤 사진을 돌릴까요?"
          hint="옆으로 누웠거나 거꾸로 된 사진, 거울처럼 뒤집고 싶은 사진을 하나 골라 주세요."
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
          title="어떻게 돌릴까요?"
          hint="버튼을 누를 때마다 사진이 바로 바뀌어요. 원하는 모양이 되면 다음으로 넘어가 주세요."
          footer={
            <>
              {back}
              <Button
                type="button"
                size="lg"
                className="h-12 px-6 text-base"
                disabled={unchanged}
                onClick={() => setStep(3)}
              >
                이대로 할게요
                <ArrowRight data-icon="inline-end" />
              </Button>
            </>
          }
        >
          <div className="flex flex-col gap-3">
            <div className="flex justify-center rounded-lg bg-muted p-2">
              <canvas
                ref={canvasRef}
                className="block h-auto max-h-[40dvh] w-auto max-w-full"
                aria-label="돌린 사진 미리보기"
              />
            </div>
            {size && (
              <p className="text-sm text-muted-foreground" role="status">
                {unchanged
                  ? "아직 돌리지 않았어요. 아래 버튼을 눌러 보세요."
                  : `바뀐 크기 ${size.width} × ${size.height}px`}
              </p>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2" role="group" aria-label="돌리기와 뒤집기">
            {actions.map(({ label, icon: Icon, run }) => (
              <Button
                key={label}
                type="button"
                size="lg"
                variant="outline"
                className="h-14 text-base"
                onClick={run}
              >
                <Icon data-icon="inline-start" />
                {label}
              </Button>
            ))}
          </div>
          {!unchanged && (
            <Button
              type="button"
              variant="ghost"
              className="self-start text-base"
              onClick={() => change(ORIENTATION_NONE)}
            >
              <Undo2 data-icon="inline-start" />
              처음 모양으로 되돌리기
            </Button>
          )}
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
                disabled={saving}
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
