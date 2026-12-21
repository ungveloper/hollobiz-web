"use client";

// STEP 08-1: 브라우저 안에서만 이미지를 읽고 그리고 저장한다(서버 전송 없음).
import {
  checkImageFile,
  checkImageSize,
  orientedSize,
  watermarkAlpha,
  watermarkBox,
  watermarkFontPx,
  watermarkTiles,
  type CropRect,
  type ImageOrientation,
  type ImageOutputType,
  type WatermarkOptions,
} from "@/app/_lib/image-tools";

export type LoadedImage = {
  file: File;
  bitmap: ImageBitmap;
  width: number;
  height: number;
};

export type LoadResult =
  | { ok: true; image: LoadedImage }
  | { ok: false; message: string };

export async function loadImageFile(file: File): Promise<LoadResult> {
  const fileCheck = checkImageFile(file);
  if (!fileCheck.ok) return fileCheck;

  let bitmap: ImageBitmap;
  try {
    // 휴대폰 사진의 회전 정보(EXIF)를 반영해 보이는 방향 그대로 읽는다
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return { ok: false, message: "이미지를 읽을 수 없습니다. 다른 파일을 선택해 주세요." };
  }

  const sizeCheck = checkImageSize(bitmap.width, bitmap.height);
  if (!sizeCheck.ok) {
    bitmap.close();
    return sizeCheck;
  }

  return {
    ok: true,
    image: {
      file,
      bitmap,
      width: bitmap.width,
      height: bitmap.height,
    },
  };
}

export function releaseImage(image: LoadedImage | null): void {
  if (!image) return;
  image.bitmap.close();
}

function canvasToBlob(
  canvas: HTMLCanvasElement,
  type: ImageOutputType,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

// width×height 캔버스에 draw로 그린 뒤 파일로 만든다(공통)
async function renderCanvas(
  width: number,
  height: number,
  type: ImageOutputType,
  quality: number,
  draw: (context: CanvasRenderingContext2D) => void,
): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) return null;

  // JPG는 투명 영역이 검게 저장되므로 흰색 배경을 깐다
  if (type === "image/jpeg") {
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
  }
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  draw(context);

  const blob = await canvasToBlob(
    canvas,
    type,
    type === "image/png" ? undefined : quality,
  );
  canvas.width = 0;
  canvas.height = 0;
  // 브라우저가 WebP 저장을 지원하지 않으면 PNG로 바뀌므로 형식을 확인한다
  if (!blob || blob.type !== type) return null;
  return blob;
}

// 원본의 source 영역을 width×height 크기로 그려 파일로 만든다
export function renderImage(
  bitmap: ImageBitmap,
  source: CropRect,
  width: number,
  height: number,
  type: ImageOutputType,
  quality = 0.92,
): Promise<Blob | null> {
  return renderCanvas(width, height, type, quality, (context) => {
    context.drawImage(
      bitmap,
      source.x,
      source.y,
      source.width,
      source.height,
      0,
      0,
      width,
      height,
    );
  });
}

// 원본을 뒤집고 돌린 모양을 캔버스(가로·세로는 orientedSize × scale)에 그린다
function drawOriented(
  context: CanvasRenderingContext2D,
  bitmap: ImageBitmap,
  orientation: ImageOrientation,
  scale: number,
): void {
  const size = orientedSize(bitmap.width, bitmap.height, orientation);
  context.save();
  context.translate((size.width * scale) / 2, (size.height * scale) / 2);
  context.rotate((orientation.turns * Math.PI) / 2);
  context.scale(orientation.flipX ? -1 : 1, orientation.flipY ? -1 : 1);
  const w = bitmap.width * scale;
  const h = bitmap.height * scale;
  context.drawImage(bitmap, -w / 2, -h / 2, w, h);
  context.restore();
}

export function renderOriented(
  bitmap: ImageBitmap,
  orientation: ImageOrientation,
  type: ImageOutputType,
): Promise<Blob | null> {
  const size = orientedSize(bitmap.width, bitmap.height, orientation);
  return renderCanvas(size.width, size.height, type, 0.92, (context) =>
    drawOriented(context, bitmap, orientation, 1),
  );
}

const WATERMARK_FONT =
  'system-ui, -apple-system, "Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif';

// 사진(width×height) 위에 글자를 그린다. 크기·여백은 사진 크기 비율이라 미리보기와 결과가 같은 모양이다.
function drawWatermark(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: WatermarkOptions,
): void {
  if (!options.text) return;
  const fontPx = watermarkFontPx(width, height, options.size);
  context.save();
  context.font = `600 ${fontPx}px ${WATERMARK_FONT}`;
  context.textBaseline = "top";
  context.textAlign = "left";
  context.globalAlpha = watermarkAlpha(options.strength);
  const white = options.color === "white";
  context.fillStyle = white ? "#ffffff" : "#111111";
  // 어떤 배경에서도 읽히도록 반대색 그림자를 살짝 넣는다
  context.shadowColor = white ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.6)";
  context.shadowBlur = Math.max(2, fontPx * 0.12);
  const textWidth = context.measureText(options.text).width;
  const textHeight = fontPx * 1.2;

  if (options.position === "tile") {
    context.translate(width / 2, height / 2);
    context.rotate(-Math.PI / 6);
    for (const point of watermarkTiles(width, height, textWidth, textHeight)) {
      context.fillText(options.text, point.x - textWidth / 2, point.y - textHeight / 2);
    }
  } else {
    const margin = Math.round(fontPx * 0.8);
    const box = watermarkBox(width, height, textWidth, textHeight, options.position, margin);
    context.fillText(options.text, box.x, box.y + fontPx * 0.1);
  }
  context.restore();
}

export function renderWatermark(
  bitmap: ImageBitmap,
  options: WatermarkOptions,
  type: ImageOutputType,
): Promise<Blob | null> {
  return renderCanvas(bitmap.width, bitmap.height, type, 0.92, (context) => {
    context.drawImage(bitmap, 0, 0);
    drawWatermark(context, bitmap.width, bitmap.height, options);
  });
}

// 화면 표시용 미리보기: 긴 변 2048px 이하로 줄여 그린다(결과 파일은 항상 원본에서 만든다)
export const PREVIEW_MAX_SIDE = 2048;

function previewScale(bitmap: ImageBitmap): number {
  return Math.min(1, PREVIEW_MAX_SIDE / Math.max(bitmap.width, bitmap.height));
}

export function drawPreview(canvas: HTMLCanvasElement, bitmap: ImageBitmap): void {
  const scale = previewScale(bitmap);
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return;
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
}

export function drawOrientedPreview(
  canvas: HTMLCanvasElement,
  bitmap: ImageBitmap,
  orientation: ImageOrientation,
): void {
  const scale = previewScale(bitmap);
  const size = orientedSize(bitmap.width, bitmap.height, orientation);
  canvas.width = Math.max(1, Math.round(size.width * scale));
  canvas.height = Math.max(1, Math.round(size.height * scale));
  const context = canvas.getContext("2d");
  if (!context) return;
  context.imageSmoothingQuality = "high";
  drawOriented(context, bitmap, orientation, scale);
}

export function drawWatermarkPreview(
  canvas: HTMLCanvasElement,
  bitmap: ImageBitmap,
  options: WatermarkOptions,
): void {
  drawPreview(canvas, bitmap);
  const context = canvas.getContext("2d");
  if (!context) return;
  drawWatermark(context, canvas.width, canvas.height, options);
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = "noopener";
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
