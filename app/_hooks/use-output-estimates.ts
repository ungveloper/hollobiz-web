"use client";

import type { LoadedImage } from "@/app/_lib/image-canvas";
import {
  IMAGE_OUTPUT_OPTIONS,
  type ImageOutputType,
} from "@/app/_lib/image-tools";
import { useEffect, useRef, useState } from "react";

// 저장 형식별 예상 결과. undefined = 계산 중, "fail" = 이 브라우저에서 만들 수 없음
export type OutputEstimate = { blob: Blob } | "fail" | undefined;
export type OutputEstimates = Partial<Record<ImageOutputType, OutputEstimate>>;

// 같은 파일을 다시 골라도 새로 읽은 이미지는 다른 번호를 갖게 한다
const imageIds = new WeakMap<LoadedImage, number>();
let nextImageId = 1;
export function imageKey(image: LoadedImage): string {
  let id = imageIds.get(image);
  if (id === undefined) {
    id = nextImageId++;
    imageIds.set(image, id);
  }
  return String(id);
}

// key가 있을 때(저장 형식 단계) 형식마다 실제로 파일을 만들어 용량을 보여준다.
// 만든 파일은 저장할 때 그대로 쓰므로 보이는 용량과 저장되는 용량이 같다.
// key는 결과에 영향을 주는 값(이미지·영역·크기·방향 등)을 모두 담아야 한다.
export function useOutputEstimates(
  key: string | null,
  render: (type: ImageOutputType) => Promise<Blob | null>,
  first: ImageOutputType,
  exclude?: string,
): OutputEstimates {
  const renderRef = useRef(render);
  const firstRef = useRef(first);
  const excludeRef = useRef(exclude);
  useEffect(() => {
    renderRef.current = render;
    firstRef.current = first;
    excludeRef.current = exclude;
  });
  const [state, setState] = useState<{
    key: string | null;
    map: OutputEstimates;
  }>({
    key: null,
    map: {},
  });

  useEffect(() => {
    if (key === null) return;
    let cancelled = false;
    // 지금 고른 형식부터 하나씩 만든다(화면이 멈추지 않도록 사이사이 쉰다)
    const types = IMAGE_OUTPUT_OPTIONS.map((option) => option.value)
      .filter((type) => type !== excludeRef.current)
      .sort(
        (a, b) =>
          Number(b === firstRef.current) - Number(a === firstRef.current),
      );
    void (async () => {
      for (const type of types) {
        await new Promise((resolve) => setTimeout(resolve, 0));
        if (cancelled) return;
        let result: OutputEstimate;
        try {
          const blob = await renderRef.current(type);
          result = blob ? { blob } : "fail";
        } catch {
          result = "fail";
        }
        if (cancelled) return;
        setState((prev) => ({
          key,
          map: { ...(prev.key === key ? prev.map : {}), [type]: result },
        }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [key]);

  return key !== null && state.key === key ? state.map : {};
}

// 미리 만든 파일이 있으면 쓰고, 없으면 새로 만든다
export async function estimatedOrRender(
  estimates: OutputEstimates,
  type: ImageOutputType,
  render: (type: ImageOutputType) => Promise<Blob | null>,
): Promise<Blob | null> {
  const ready = estimates[type];
  if (ready && ready !== "fail") return ready.blob;
  return render(type);
}
