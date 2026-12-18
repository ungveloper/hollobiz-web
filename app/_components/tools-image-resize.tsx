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
import { Download } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

const PERCENTS = [25, 50, 75, 100, 150, 200] as const;

export default function ToolsImageResize(): ReactNode {
  const { image, error, loading, select, clear, setError } = useImageFile();
  const [widthText, setWidthText] = useState("");
  const [heightText, setHeightText] = useState("");
  const [keepRatio, setKeepRatio] = useState(true);
  const [type, setType] = useState<ImageOutputType>("image/png");
  const [quality, setQuality] = useState(0.92);
  const [saving, setSaving] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const widthId = useId();
  const heightId = useId();
  const ratioId = useId();

  const setSize = (size: { width: number; height: number }) => {
    setWidthText(String(size.width));
    setHeightText(String(size.height));
  };

  useEffect(() => {
    if (!image || !canvasRef.current) return;
    drawPreview(canvasRef.current, image.bitmap);
    setSize({ width: image.width, height: image.height });
    setType(defaultOutputType(image.file.type));
  }, [image]);

  const changeSide = (side: "width" | "height", text: string) => {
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
      ? ({ ok: false, message: "가로와 세로를 1 이상의 정수로 입력해 주세요." } as const)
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
        setError("이 브라우저에서는 선택한 형식으로 저장할 수 없습니다. 다른 형식을 선택해 주세요.");
        return;
      }
      downloadBlob(
        blob,
        outputFileName(image.file.name, `${check.width}x${check.height}`, type),
      );
    } catch {
      setError("이미지를 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setSaving(false);
    }
  };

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
          <div className="flex justify-center rounded-lg bg-muted p-2">
            <canvas
              ref={canvasRef}
              className="block h-auto max-h-[50dvh] w-auto max-w-full"
              aria-label="크기를 바꿀 이미지 미리보기"
            />
          </div>

          <p className="text-sm text-muted-foreground">
            원본 {image.width} × {image.height}px
          </p>

          <div className="flex flex-wrap gap-2" role="group" aria-label="비율로 조절">
            {PERCENTS.map((percent) => (
              <Button
                key={percent}
                type="button"
                size="sm"
                variant="outline"
                disabled={saving}
                onClick={() => setSize(percentSize(image.width, image.height, percent))}
              >
                {percent}%
              </Button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={widthId}>가로(px)</Label>
              <Input
                id={widthId}
                inputMode="numeric"
                value={widthText}
                disabled={saving}
                aria-invalid={width === null || !check.ok}
                onChange={(event) => changeSide("width", event.target.value)}
              />
            </div>
            <div className="flex min-w-0 flex-col gap-1.5">
              <Label htmlFor={heightId}>세로(px)</Label>
              <Input
                id={heightId}
                inputMode="numeric"
                value={heightText}
                disabled={saving}
                aria-invalid={height === null || !check.ok}
                onChange={(event) => changeSide("height", event.target.value)}
              />
            </div>
          </div>

          <label htmlFor={ratioId} className="flex items-center gap-2 text-sm">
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
              className="size-4 accent-primary"
            />
            원본 비율 유지
          </label>

          {!check.ok && (
            <p className="text-sm text-destructive" role="status">
              {check.message}
            </p>
          )}

          <ToolsImageOutput
            type={type}
            quality={quality}
            onTypeChange={setType}
            onQualityChange={setQuality}
            disabled={saving}
          />

          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={() => void save()} disabled={saving || !check.ok}>
              {saving ? <Spinner /> : <Download />}
              크기 바꾼 이미지 저장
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
