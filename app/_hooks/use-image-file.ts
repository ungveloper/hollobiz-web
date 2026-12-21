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

  useEffect(
    () => () => {
      requestNo.current += 1;
      releaseImage(current.current);
      current.current = null;
    },
    [],
  );

  return { image, error, loading, select, clear, setError };
}
