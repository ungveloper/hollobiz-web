// STEP 08-1: 이미지 도구(자르기·크기 조절) 공통 계산.
// 이미지는 서버로 보내지 않고 브라우저 안에서만 처리한다. 이 파일은 DOM 없이 계산만 한다.

export const IMAGE_MAX_FILE_BYTES = 30 * 1024 * 1024;
// 모바일 Safari 캔버스 한도(약 16.7MP)를 넘지 않도록 입력·출력 모두 제한
export const IMAGE_MAX_PIXELS = 16_777_216;
export const IMAGE_MAX_SIDE = 8192;
export const IMAGE_MIN_SIDE = 1;

export const IMAGE_INPUT_TYPES = [
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
] as const;

export type ImageOutputType = "image/png" | "image/jpeg" | "image/webp";

export const IMAGE_OUTPUT_OPTIONS: readonly {
  value: ImageOutputType;
  label: string;
}[] = [
  { value: "image/png", label: "PNG" },
  { value: "image/jpeg", label: "JPG" },
  { value: "image/webp", label: "WebP" },
];

export type ImageFileCheck =
  | { ok: true }
  | { ok: false; message: string };

export function checkImageFile(file: {
  type: string;
  size: number;
}): ImageFileCheck {
  if (!(IMAGE_INPUT_TYPES as readonly string[]).includes(file.type)) {
    return {
      ok: false,
      message: "PNG, JPG, WebP, GIF 이미지만 사용할 수 있습니다.",
    };
  }
  if (!Number.isFinite(file.size) || file.size <= 0) {
    return { ok: false, message: "비어 있는 파일입니다." };
  }
  if (file.size > IMAGE_MAX_FILE_BYTES) {
    return { ok: false, message: "30MB 이하의 이미지만 사용할 수 있습니다." };
  }
  return { ok: true };
}

export function checkImageSize(width: number, height: number): ImageFileCheck {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < IMAGE_MIN_SIDE ||
    height < IMAGE_MIN_SIDE
  ) {
    return { ok: false, message: "이미지를 읽을 수 없습니다." };
  }
  if (
    width > IMAGE_MAX_SIDE ||
    height > IMAGE_MAX_SIDE ||
    width * height > IMAGE_MAX_PIXELS
  ) {
    return {
      ok: false,
      message: "가로·세로 8192px, 전체 1,600만 화소 이하의 이미지만 사용할 수 있습니다.",
    };
  }
  return { ok: true };
}

// 원본 형식을 유지하되 GIF는 첫 장면만 저장되므로 PNG로 저장
export function defaultOutputType(inputType: string): ImageOutputType {
  if (inputType === "image/jpeg" || inputType === "image/webp") return inputType;
  return "image/png";
}

export function outputExtension(type: ImageOutputType): string {
  return type === "image/jpeg" ? "jpg" : type === "image/webp" ? "webp" : "png";
}

// 다운로드 파일 이름: 원래 이름(확장자 제외)에 작업 이름(없으면 생략)과 새 확장자를 붙인다
export function outputFileName(
  originalName: string,
  suffix: string,
  type: ImageOutputType,
): string {
  const base = originalName
    .replace(/\.[^./\\]*$/, "")
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "")
    .trim()
    .slice(0, 100);
  return `${base || "image"}${suffix ? `-${suffix}` : ""}.${outputExtension(type)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
}

export function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/* ---------- 자르기 ---------- */

export type CropRect = { x: number; y: number; width: number; height: number };

export const CROP_ASPECTS: readonly { label: string; value: number | null }[] = [
  { label: "자유", value: null },
  { label: "1:1", value: 1 },
  { label: "4:3", value: 4 / 3 },
  { label: "3:4", value: 3 / 4 },
  { label: "16:9", value: 16 / 9 },
  { label: "9:16", value: 9 / 16 },
];

// 이미지 중앙에 주어진 비율로 가장 큰 영역(비율 없으면 80%)
export function initialCrop(
  imageWidth: number,
  imageHeight: number,
  aspect: number | null,
): CropRect {
  if (aspect === null) {
    const width = Math.max(1, Math.round(imageWidth * 0.8));
    const height = Math.max(1, Math.round(imageHeight * 0.8));
    return {
      x: Math.round((imageWidth - width) / 2),
      y: Math.round((imageHeight - height) / 2),
      width,
      height,
    };
  }
  let width = imageWidth;
  let height = Math.round(width / aspect);
  if (height > imageHeight) {
    height = imageHeight;
    width = Math.round(height * aspect);
  }
  width = clampInt(width, 1, imageWidth);
  height = clampInt(height, 1, imageHeight);
  return {
    x: Math.floor((imageWidth - width) / 2),
    y: Math.floor((imageHeight - height) / 2),
    width,
    height,
  };
}

// 영역을 이미지 안쪽 정수 좌표로 고정
export function clampCrop(
  rect: CropRect,
  imageWidth: number,
  imageHeight: number,
): CropRect {
  const width = clampInt(rect.width, 1, imageWidth);
  const height = clampInt(rect.height, 1, imageHeight);
  return {
    x: clampInt(rect.x, 0, imageWidth - width),
    y: clampInt(rect.y, 0, imageHeight - height),
    width,
    height,
  };
}

export function moveCrop(
  start: CropRect,
  dx: number,
  dy: number,
  imageWidth: number,
  imageHeight: number,
): CropRect {
  return clampCrop(
    { ...start, x: start.x + dx, y: start.y + dy },
    imageWidth,
    imageHeight,
  );
}

export type CropHandle = "nw" | "ne" | "sw" | "se";

// 모서리 손잡이로 크기 조절. 반대쪽 모서리를 고정하고 비율이 있으면 유지한다.
export function resizeCrop(
  start: CropRect,
  handle: CropHandle,
  dx: number,
  dy: number,
  aspect: number | null,
  imageWidth: number,
  imageHeight: number,
  minSide = 8,
): CropRect {
  const left = handle === "nw" || handle === "sw";
  const top = handle === "nw" || handle === "ne";
  const anchorX = left ? start.x + start.width : start.x;
  const anchorY = top ? start.y + start.height : start.y;
  // 고정 모서리에서 이미지 끝까지 허용되는 최대 크기
  const maxW = left ? anchorX : imageWidth - anchorX;
  const maxH = top ? anchorY : imageHeight - anchorY;
  const min = Math.min(minSide, maxW, maxH);

  let width = start.width + (left ? -dx : dx);
  let height = start.height + (top ? -dy : dy);

  if (aspect !== null) {
    // 더 많이 움직인 축을 기준으로 비율을 맞춘다
    if (Math.abs(width / start.width) >= Math.abs(height / start.height)) {
      height = width / aspect;
    } else {
      width = height * aspect;
    }
    const limit = Math.min(maxW, maxH * aspect);
    width = Math.min(Math.max(width, min), limit);
    height = width / aspect;
  } else {
    width = Math.min(Math.max(width, min), maxW);
    height = Math.min(Math.max(height, min), maxH);
  }

  width = Math.max(1, Math.round(width));
  height = Math.max(1, Math.round(height));
  return clampCrop(
    {
      x: left ? anchorX - width : anchorX,
      y: top ? anchorY - height : anchorY,
      width,
      height,
    },
    imageWidth,
    imageHeight,
  );
}

/* ---------- 크기 조절 ---------- */

export type ResizeCheck =
  | { ok: true; width: number; height: number }
  | { ok: false; message: string };

// 비율 유지 시 한쪽 값을 바꾸면 다른 쪽을 계산
export function linkedSize(
  originalWidth: number,
  originalHeight: number,
  changed: "width" | "height",
  value: number,
): { width: number; height: number } {
  if (changed === "width") {
    const width = clampInt(value, 1, IMAGE_MAX_SIDE);
    return {
      width,
      height: clampInt((width * originalHeight) / originalWidth, 1, IMAGE_MAX_SIDE),
    };
  }
  const height = clampInt(value, 1, IMAGE_MAX_SIDE);
  return {
    width: clampInt((height * originalWidth) / originalHeight, 1, IMAGE_MAX_SIDE),
    height,
  };
}

export function percentSize(
  originalWidth: number,
  originalHeight: number,
  percent: number,
): { width: number; height: number } {
  return {
    width: clampInt((originalWidth * percent) / 100, 1, IMAGE_MAX_SIDE),
    height: clampInt((originalHeight * percent) / 100, 1, IMAGE_MAX_SIDE),
  };
}

export function checkResize(width: number, height: number): ResizeCheck {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1
  ) {
    return { ok: false, message: "가로와 세로를 1 이상의 정수로 입력해 주세요." };
  }
  const size = checkImageSize(width, height);
  if (!size.ok) return { ok: false, message: size.message };
  return { ok: true, width, height };
}

// 입력값 문자열을 정수로. 빈 값·소수·문자는 null
export function parseSide(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,5}$/.test(trimmed)) return null;
  return Number(trimmed);
}

/* ---------- 용량 줄이기 (STEP 08-1b) ---------- */

export type CompressLevel = "light" | "normal" | "strong";

export const COMPRESS_LEVELS: readonly {
  value: CompressLevel;
  title: string;
  description: string;
  quality: number;
}[] = [
  { value: "light", title: "조금 줄이기", description: "화질을 거의 그대로 두고 용량을 줄여요.", quality: 0.9 },
  { value: "normal", title: "보통으로 줄이기", description: "눈으로는 차이가 거의 없어요. 대부분 이걸 추천해요.", quality: 0.8 },
  { value: "strong", title: "많이 줄이기", description: "용량을 가장 작게 줄여요. 메신저나 게시판에 올릴 때 좋아요.", quality: 0.65 },
];

export function compressQuality(level: CompressLevel): number {
  return COMPRESS_LEVELS.find((option) => option.value === level)?.quality ?? 0.8;
}

// 줄일 때 쓸 형식: JPG는 JPG, 나머지(PNG·WebP·GIF)는 투명 배경을 지키는 WebP
export function compressOutputType(inputType: string): ImageOutputType {
  return inputType === "image/jpeg" ? "image/jpeg" : "image/webp";
}

// 긴 쪽이 maxSide보다 크면 비율을 지켜 줄인 크기(작으면 그대로)
export const COMPRESS_MAX_SIDE = 1920;

export function fitWithin(
  width: number,
  height: number,
  maxSide: number,
): { width: number; height: number } {
  const long = Math.max(width, height);
  if (long <= maxSide) return { width, height };
  const scale = maxSide / long;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

// 줄어든 비율(%) — 커졌으면 음수
export function savedPercent(before: number, after: number): number {
  if (!(before > 0)) return 0;
  return Math.round(((before - after) / before) * 100);
}

/* ---------- 회전·뒤집기 ---------- */

// 원본에 적용할 방향: 시계 방향 90° 회전 횟수와 원본 기준 좌우·상하 뒤집기.
// 그릴 때는 원본을 먼저 뒤집고(flip) 그다음 돌린다(turns).
export type ImageOrientation = {
  turns: 0 | 1 | 2 | 3;
  flipX: boolean;
  flipY: boolean;
};

export const ORIENTATION_NONE: ImageOrientation = { turns: 0, flipX: false, flipY: false };

export function rotateOrientation(
  o: ImageOrientation,
  direction: "left" | "right",
): ImageOrientation {
  const turns = ((o.turns + (direction === "right" ? 1 : 3)) % 4) as ImageOrientation["turns"];
  return { ...o, turns };
}

// 화면에 보이는 방향 기준으로 뒤집는다. 90°/270° 돌린 상태에서는 원본의 반대 축이 화면 가로가 된다.
export function flipOrientation(
  o: ImageOrientation,
  axis: "horizontal" | "vertical",
): ImageOrientation {
  const sideways = o.turns % 2 === 1;
  const flipSourceX = (axis === "horizontal") !== sideways;
  return flipSourceX ? { ...o, flipX: !o.flipX } : { ...o, flipY: !o.flipY };
}

// 같은 모양을 한 가지로 맞춘다(좌우+상하 뒤집기 = 180° 회전)
export function normalizeOrientation(o: ImageOrientation): ImageOrientation {
  if (o.flipX && o.flipY) {
    return { turns: ((o.turns + 2) % 4) as ImageOrientation["turns"], flipX: false, flipY: false };
  }
  return o;
}

export function isOrientationNone(o: ImageOrientation): boolean {
  const n = normalizeOrientation(o);
  return n.turns === 0 && !n.flipX && !n.flipY;
}

export function orientedSize(
  width: number,
  height: number,
  o: ImageOrientation,
): { width: number; height: number } {
  return o.turns % 2 === 1 ? { width: height, height: width } : { width, height };
}

// 원본 좌표 (x, y)가 결과 이미지에서 놓이는 좌표(픽셀 중심 기준 검증용)
export function orientPoint(
  x: number,
  y: number,
  width: number,
  height: number,
  o: ImageOrientation,
): { x: number; y: number } {
  let px = o.flipX ? width - x : x;
  let py = o.flipY ? height - y : y;
  for (let i = 0; i < o.turns; i += 1) {
    // 시계 방향 90°: (x, y) → (h - y, x), 가로·세로가 바뀐다
    const h = i % 2 === 0 ? height : width;
    [px, py] = [h - py, px];
  }
  return { x: px, y: py };
}

/* ---------- 글자 넣기(워터마크) ---------- */

export const WATERMARK_MAX_LENGTH = 40;

export type WatermarkPosition =
  | "bottom-right"
  | "bottom-left"
  | "top-right"
  | "top-left"
  | "center"
  | "tile";
export type WatermarkSize = "small" | "medium" | "large";
export type WatermarkColor = "white" | "black";
export type WatermarkStrength = "light" | "normal" | "strong";

export type WatermarkOptions = {
  text: string;
  position: WatermarkPosition;
  size: WatermarkSize;
  color: WatermarkColor;
  strength: WatermarkStrength;
};

export const WATERMARK_POSITIONS: readonly { value: WatermarkPosition; label: string }[] = [
  { value: "bottom-right", label: "오른쪽 아래" },
  { value: "bottom-left", label: "왼쪽 아래" },
  { value: "top-right", label: "오른쪽 위" },
  { value: "top-left", label: "왼쪽 위" },
  { value: "center", label: "가운데" },
  { value: "tile", label: "사진 전체에 여러 번" },
];

export const WATERMARK_SIZES: readonly { value: WatermarkSize; label: string; ratio: number }[] = [
  { value: "small", label: "작게", ratio: 0.035 },
  { value: "medium", label: "보통", ratio: 0.055 },
  { value: "large", label: "크게", ratio: 0.085 },
];

export const WATERMARK_COLORS: readonly { value: WatermarkColor; label: string }[] = [
  { value: "white", label: "흰 글자" },
  { value: "black", label: "검은 글자" },
];

export const WATERMARK_STRENGTHS: readonly {
  value: WatermarkStrength;
  label: string;
  alpha: number;
}[] = [
  { value: "light", label: "연하게", alpha: 0.4 },
  { value: "normal", label: "보통", alpha: 0.65 },
  { value: "strong", label: "진하게", alpha: 0.9 },
];

export const WATERMARK_DEFAULTS: Omit<WatermarkOptions, "text"> = {
  position: "bottom-right",
  size: "medium",
  color: "white",
  strength: "normal",
};

// 한 줄로 만들고 앞뒤 공백을 지운 뒤 최대 길이로 자른다(글자 단위)
export function cleanWatermarkText(text: string): string {
  const oneLine = text.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return Array.from(oneLine).slice(0, WATERMARK_MAX_LENGTH).join("");
}

// 글자 크기(px): 사진 짧은 변 기준 비율, 최소 12px
export function watermarkFontPx(width: number, height: number, size: WatermarkSize): number {
  const ratio = WATERMARK_SIZES.find((s) => s.value === size)?.ratio ?? 0.055;
  return Math.max(12, Math.round(Math.min(width, height) * ratio));
}

export function watermarkAlpha(strength: WatermarkStrength): number {
  return WATERMARK_STRENGTHS.find((s) => s.value === strength)?.alpha ?? 0.65;
}

// 한 번 넣을 때 글자 상자의 왼쪽 위 좌표. 글자가 사진보다 넓으면 왼쪽 여백부터 시작한다.
export function watermarkBox(
  width: number,
  height: number,
  textWidth: number,
  textHeight: number,
  position: Exclude<WatermarkPosition, "tile">,
  margin: number,
): { x: number; y: number } {
  const left = margin;
  const right = Math.max(margin, width - margin - textWidth);
  const top = margin;
  const bottom = Math.max(margin, height - margin - textHeight);
  switch (position) {
    case "bottom-right":
      return { x: right, y: bottom };
    case "bottom-left":
      return { x: left, y: bottom };
    case "top-right":
      return { x: right, y: top };
    case "top-left":
      return { x: left, y: top };
    case "center":
      return {
        x: Math.max(0, (width - textWidth) / 2),
        y: Math.max(0, (height - textHeight) / 2),
      };
  }
}

// 여러 번 넣기: 사진 중심을 기준으로 기울인 좌표계에서 글자를 놓을 중심점들(사진을 덮을 만큼)
export function watermarkTiles(
  width: number,
  height: number,
  textWidth: number,
  textHeight: number,
): { x: number; y: number }[] {
  const stepX = Math.max(textWidth * 1.6, textHeight * 4);
  const stepY = textHeight * 4;
  const reach = Math.hypot(width, height) / 2 + Math.max(stepX, stepY);
  const points: { x: number; y: number }[] = [];
  let row = 0;
  for (let y = -reach; y <= reach; y += stepY, row += 1) {
    const shift = row % 2 === 0 ? 0 : stepX / 2;
    for (let x = -reach + shift; x <= reach; x += stepX) {
      points.push({ x, y });
      if (points.length >= 2000) return points;
    }
  }
  return points;
}
