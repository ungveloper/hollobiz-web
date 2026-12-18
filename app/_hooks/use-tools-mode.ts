"use client";

import { useSyncExternalStore } from "react";

// STEP 08-1: 업무 도구 화면 방식(차근차근 단계형 / 한 화면에서 모두 보기)을 이 브라우저에 기억한다.
// 즐겨찾기로 다시 찾아오는 분도 같은 방식으로 보도록 localStorage에 저장한다(서버 저장 없음).
export type ToolsMode = "guided" | "all";

export const TOOLS_MODE_KEY = "hollobiz.tools.mode";
const EVENT = "hollobiz-tools-mode";

// localStorage를 쓸 수 없을 때 이번 방문 동안만 쓰는 값
let memory: ToolsMode | null = null;

export function parseToolsMode(value: unknown): ToolsMode | null {
  return value === "guided" || value === "all" ? value : null;
}

function read(): ToolsMode | null {
  try {
    return parseToolsMode(window.localStorage.getItem(TOOLS_MODE_KEY));
  } catch {
    return null;
  }
}

export function saveToolsMode(mode: ToolsMode): void {
  try {
    window.localStorage.setItem(TOOLS_MODE_KEY, mode);
  } catch {
    // 저장이 막힌 브라우저(사생활 보호 모드 등)에서는 이번 방문 동안만 적용
    memory = mode;
  }
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(onChange: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === TOOLS_MODE_KEY) onChange();
  };
  window.addEventListener(EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

// 서버 렌더링과 첫 화면에서는 "unknown"(아직 읽지 않음), 저장값이 없으면 null
export function useToolsMode(): ToolsMode | null | "unknown" {
  return useSyncExternalStore(
    subscribe,
    () => read() ?? memory,
    () => "unknown" as const,
  );
}
