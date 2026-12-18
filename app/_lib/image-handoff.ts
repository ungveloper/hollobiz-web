"use client";

// STEP 08-1: "이어서 하기" — 방금 만든 이미지를 다시 올리지 않고 다음 도구로 넘긴다.
// 같은 탭 안의 화면 이동 동안만 메모리에 잠시 보관하며, 다음 도구가 한 번 꺼내면 비운다.
let pending: File | null = null;

export function setPendingImage(file: File): void {
  pending = file;
}

export function takePendingImage(): File | null {
  const file = pending;
  pending = null;
  return file;
}
