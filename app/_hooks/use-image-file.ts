"use client";

import {
  loadImageFile,
  releaseImage,
  type LoadedImage,
} from "@/app/_lib/image-canvas";
import { useCallback, useEffect, useRef, useState } from "react";

// 선택한 이미지 하나를 읽고, 바꾸거나 페이지를 떠날 때 메모리를 해제한다
export function useImageFile() {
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
