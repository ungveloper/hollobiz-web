"use client";

import { takePendingImage } from "@/app/_lib/image-handoff";
import {
  loadImageFile,
  releaseImage,
  type LoadedImage,
} from "@/app/_lib/image-canvas";
import { useCallback, useEffect, useRef, useState } from "react";

// 선택한 이미지 하나를 읽고, 바꾸거나 페이지를 떠날 때 메모리를 해제한다
// onLoad는 새 이미지를 연 직후 한 번 호출된다(도구별 초기화·다음 단계 이동용).
export function useImageFile(onLoad?: (image: LoadedImage) => void) {
  const onLoadRef = useRef(onLoad);
  useEffect(() => {
    onLoadRef.current = onLoad;
  });
  const [image, setImage] = useState<LoadedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const current = useRef<LoadedImage | null>(null);
  const requestNo = useRef(0);

  const replace = useCallback((next: LoadedImage | null) => {
    releaseImage(current.current);
    current.current = next;
    setImage(next);
  }, []);

  const select = useCallback(
    async (file: File) => {
      const no = ++requestNo.current;
      setLoading(true);
      setError(null);
      const result = await loadImageFile(file);
      // 더 늦게 고른 파일이 있으면 이전 결과는 버린다
      if (no !== requestNo.current) {
        if (result.ok) releaseImage(result.image);
        return;
      }
      setLoading(false);
      if (result.ok) {
        replace(result.image);
        onLoadRef.current?.(result.image);
      } else {
        setError(result.message);
      }
    },
    [replace],
  );

  const clear = useCallback(() => {
    requestNo.current += 1;
    setLoading(false);
    setError(null);
    replace(null);
  }, [replace]);

  // 앞 도구에서 "이어서 하기"로 넘겨받은 이미지가 있으면 바로 연다
  useEffect(() => {
    const file = takePendingImage();
    if (!file) return;
    queueMicrotask(() => void select(file));
  }, [select]);

  // 페이지를 떠날 때 이미지를 직접 닫지 않는다. Next.js(cacheComponents)는 다른 페이지로
  // 이동해도 화면 상태를 숨겨서 보관했다가 돌아오면 그대로 보여주는데, 이때 effect 정리가
  // 먼저 실행된다. 여기서 닫으면 돌아왔을 때 닫힌 이미지를 그리다 오류가 난다
  // (InvalidStateError: The image source is detached). 페이지가 완전히 사라지면
  // 브라우저가 메모리를 정리하고, 다른 사진을 고르면 replace()가 이전 이미지를 바로 닫는다.

  return { image, error, loading, select, clear, setError };
}
