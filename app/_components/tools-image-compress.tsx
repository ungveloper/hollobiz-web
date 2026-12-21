"use client";

import ToolsDonePanel from "@/app/_components/tools-done-panel";
import ToolsImagePicker from "@/app/_components/tools-image-picker";
import ToolsStepFrame from "@/app/_components/tools-step-frame";
import { useImageFile } from "@/app/_hooks/use-image-file";
import { downloadBlob, renderImage } from "@/app/_lib/image-canvas";
import {
  COMPRESS_LEVELS,
  COMPRESS_MAX_SIDE,
  compressOutputType,
  compressQuality,
  fitWithin,
  formatBytes,
  outputFileName,
  savedPercent,
  type CompressLevel,
} from "@/app/_lib/image-tools";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { cn } from "cn";
import { ArrowLeft, ArrowRight, Download } from "lucide-react";
import type { ReactNode } from "react";
import { useId, useState } from "react";

const HREF = "/tools/image-compress";
const TOTAL_STEPS = 4;

type Result = { blob: Blob; name: string; width: number; height: number };

export default function ToolsImageCompress(): ReactNode {
  const [step, setStep] = useState(1);
  const [level, setLevel] = useState<CompressLevel>("normal");
  const [shrink, setShrink] = useState(true);
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [saved, setSaved] = useState<File | null>(null);
  const shrinkId = useId();

  // 새 이미지: 설정을 초기화하고 다음 단계로
  const { image, error, loading, select, clear, setError } = useImageFile(() => {
    setResult(null);
    setSaved(null);
    setStep(2);
  });

  const tooBig =
    image !== null && Math.max(image.width, image.height) > COMPRESS_MAX_SIDE;

  const restart = () => {
    clear();
    setResult(null);
    setSaved(null);
    setStep(1);
  };

  // 설정대로 줄여 본다(아직 저장하지 않음)
  const compress = async () => {
    if (!image) return;
    setWorking(true);
    setError(null);
    try {
      const size =
        tooBig && shrink
          ? fitWithin(image.width, image.height, COMPRESS_MAX_SIDE)
          : { width: image.width, height: image.height };
      const type = compressOutputType(image.file.type);
      const blob = await renderImage(
        image.bitmap,
        { x: 0, y: 0, width: image.width, height: image.height },
        size.width,
        size.height,
        type,
        compressQuality(level),
      );
      if (!blob) {
        setError("이 브라우저에서는 용량을 줄일 수 없어요. 다른 브라우저(크롬 등)에서 해 주세요.");
        return;
      }
      setResult({
        blob,
        name: outputFileName(image.file.name, "small", type),
        ...size,
      });
      setStep(3);
    } catch {
      setError("용량을 줄이지 못했어요. 한 번 더 눌러 주세요.");
    } finally {
      setWorking(false);
    }
  };

  const save = () => {
    if (!result) return;
    downloadBlob(result.blob, result.name);
    setSaved(new File([result.blob], result.name, { type: result.blob.type }));
    setStep(4);
  };

  const current = image ? step : 1;
  const percent = image && result ? savedPercent(image.file.size, result.blob.size) : 0;

  const back = (
    <Button
      type="button"
      size="lg"
      variant="ghost"
      className="h-12 text-base"
      disabled={working}
      onClick={() => (current === 2 ? restart() : setStep(current - 1))}
    >
      <ArrowLeft data-icon="inline-start" />
      {current === 2 ? "다른 사진 고르기" : "이전으로"}
    </Button>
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
          title="어떤 사진의 용량을 줄일까요?"
          hint="용량이 커서 보내기 어려운 사진을 하나 골라 주세요."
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
          title="얼마나 줄일까요?"
          hint={`지금 사진은 ${formatBytes(image.file.size)}이에요. 잘 모르시겠다면 '보통으로 줄이기'를 골라 주세요.`}
          footer={
            <>
              {back}
              <Button
                type="button"
                size="lg"
                className="h-12 px-6 text-base"
                disabled={working}
                onClick={() => void compress()}
              >
                {working ? <Spinner /> : null}
                줄여 보기
                {!working && <ArrowRight data-icon="inline-end" />}
              </Button>
            </>
          }
        >
          <div role="radiogroup" aria-label="줄이는 정도" className="grid gap-3">
            {COMPRESS_LEVELS.map((option) => {
              const selected = option.value === level;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={working}
                  onClick={() => setLevel(option.value)}
                  className={cn(
                    "flex flex-col gap-1 rounded-xl border-2 p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
                    selected ? "border-primary bg-muted" : "border-border hover:bg-muted",
                  )}
                >
                  <span className="text-base font-semibold">{option.title}</span>
                  <span className="text-sm text-muted-foreground">{option.description}</span>
                </button>
              );
            })}
          </div>

          {tooBig && (
            <label htmlFor={shrinkId} className="flex items-start gap-2 text-base">
              <input
                id={shrinkId}
                type="checkbox"
                checked={shrink}
                disabled={working}
                onChange={(event) => setShrink(event.target.checked)}
                className="mt-1 size-5 accent-primary"
              />
              <span>
                사진이 커요({image.width} × {image.height}px). 긴 쪽을 {COMPRESS_MAX_SIDE}px로 맞춰서 더 많이 줄일게요.
                <span className="block text-sm text-muted-foreground">
                  화면이나 메신저에서 보기에는 충분한 크기예요.
                </span>
              </span>
            </label>
          )}
        </ToolsStepFrame>
      )}

      {current === 3 && image && result && (
        <ToolsStepFrame
          step={3}
          total={TOTAL_STEPS}
          title={percent > 0 ? `${percent}% 줄었어요` : "이미 충분히 작은 사진이에요"}
          hint={
            percent > 0
              ? "이대로 저장하시면 돼요."
              : "더 줄어들지 않았어요. 원래 사진을 그대로 쓰셔도 괜찮아요. 그래도 저장하실 수 있어요."
          }
          footer={
            <>
              {back}
              <Button type="button" size="lg" className="h-12 px-6 text-base" onClick={save}>
                <Download data-icon="inline-start" />
                저장하기
              </Button>
            </>
          }
        >
          <dl className="grid grid-cols-2 gap-3" aria-live="polite">
            <div className="flex flex-col gap-1 rounded-xl border border-border p-4">
              <dt className="text-sm text-muted-foreground">원래 사진</dt>
              <dd className="text-xl font-semibold">{formatBytes(image.file.size)}</dd>
              <dd className="text-sm text-muted-foreground">
                {image.width} × {image.height}px
              </dd>
            </div>
            <div className="flex flex-col gap-1 rounded-xl border-2 border-primary bg-muted p-4">
              <dt className="text-sm text-muted-foreground">줄인 사진</dt>
              <dd className="text-xl font-semibold">{formatBytes(result.blob.size)}</dd>
              <dd className="text-sm text-muted-foreground">
                {result.width} × {result.height}px
              </dd>
            </div>
          </dl>
        </ToolsStepFrame>
      )}

      {current === 4 && saved && (
        <ToolsStepFrame step={4} total={TOTAL_STEPS} title="다 됐어요!">
          <ToolsDonePanel
            currentHref={HREF}
            message={`${saved.name} 파일로 저장했어요.`}
            result={saved}
            onSaveAgain={save}
            onRestart={restart}
          />
        </ToolsStepFrame>
      )}
    </div>
  );
}
