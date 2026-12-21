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
import { downloadBlob, renderImage } from "@/app/_lib/image-canvas";
import {
  outputFileName,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { Alert, AlertDescription } from "@/app/_shadcn/components/ui/alert";
import { Button } from "@/app/_shadcn/components/ui/button";
import { Spinner } from "@/app/_shadcn/components/ui/spinner";
import { ArrowLeft, Download } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

const HREF = "/tools/image-convert";
const TOTAL_STEPS = 3;

const INPUT_LABEL: Record<string, string> = {
  "image/png": "PNG",
  "image/jpeg": "JPG",
  "image/webp": "WebP",
  "image/gif": "GIF",
};

// 바꿀 형식 기본값: 지금과 다른 형식 중 가장 많이 쓰는 것
function defaultTarget(inputType: string): ImageOutputType {
  return inputType === "image/jpeg" ? "image/png" : "image/jpeg";
}

export default function ToolsImageConvert(): ReactNode {
  const [step, setStep] = useState(1);
  const [type, setType] = useState<ImageOutputType>("image/jpeg");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<File | null>(null);

  // 새 이미지: 바꿀 형식을 정하고 다음 단계로
  const { image, error, loading, select, clear, setError } = useImageFile((loaded) => {
    setType(defaultTarget(loaded.file.type));
    setSaved(null);
    setStep(2);
  });

  const restart = () => {
    clear();
    setSaved(null);
    setStep(1);
  };

  // 형식 고르는 단계에서 형식별 예상 용량(실제로 만든 파일)을 계산한다
  const render = (target: ImageOutputType) =>
    image
      ? renderImage(
          image.bitmap,
          { x: 0, y: 0, width: image.width, height: image.height },
          image.width,
          image.height,
          target,
        )
      : Promise.resolve(null);
  const estimates = useOutputEstimates(
    image && step === 2 ? imageKey(image) : null,
    render,
    type,
    image?.file.type,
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
      // 형식만 바뀌므로 이름은 그대로 두고 확장자만 바꾼다(지금 형식은 선택지에 없음)
      const name = outputFileName(image.file.name, "", type);
      downloadBlob(blob, name);
      setSaved(new File([blob], name, { type }));
      setStep(3);
    } catch {
      setError("저장하지 못했어요. 한 번 더 눌러 주세요.");
    } finally {
      setSaving(false);
    }
  };

  const current = image ? step : 1;
  const inputLabel = image ? (INPUT_LABEL[image.file.type] ?? "이미지") : "";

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
          title="어떤 사진의 형식을 바꿀까요?"
          hint="예를 들어 PNG를 JPG로, WebP를 PNG로 바꿀 수 있어요. 사진을 하나 골라 주세요."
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
          title="어떤 형식으로 바꿀까요?"
          hint={`지금 사진은 ${inputLabel} 파일이에요. 바꿀 형식을 골라 주세요.${image.file.type === "image/gif" ? " 움직이는 GIF는 첫 장면만 저장돼요." : ""}`}
          footer={
            <>
              <Button
                type="button"
                size="lg"
                variant="ghost"
                className="h-12 text-base"
                disabled={saving}
                onClick={restart}
              >
                <ArrowLeft data-icon="inline-start" />
                다른 사진 고르기
              </Button>
              <Button
                type="button"
                size="lg"
                className="h-12 px-6 text-base"
                disabled={saving}
                onClick={() => void save()}
              >
                {saving ? <Spinner /> : <Download data-icon="inline-start" />}
                바꿔서 저장하기
              </Button>
            </>
          }
        >
          <ToolsImageOutput
            type={type}
            onTypeChange={setType}
            disabled={saving}
            exclude={image.file.type}
            estimates={estimates}
            originalBytes={image.file.size}
          />
        </ToolsStepFrame>
      )}

      {current === 3 && saved && (
        <ToolsStepFrame step={3} total={TOTAL_STEPS} title="다 됐어요!">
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
