export const TOOLS_NAVS = [
  {
    label: "이미지",
    items: [
      { label: "이미지 자르기", href: "/tools/image-crop" },
      { label: "이미지 크기 조절", href: "/tools/image-resize" },
    ],
  },
] as const;

// 사이드바 구조 확인용 예시. 실제 대화 기록은 아님.
export const RECENT_CHAT_PREVIEWS = [
  { id: "preview-1", title: "지난달 마케팅 이미지 검색" },
  { id: "preview-2", title: "이미지 크기 조절 방법" },
  { id: "preview-3", title: "업무 자료 및 에셋 분류" },
  { id: "preview-4", title: "마케팅 콘텐츠 초안 작성" },
] as const;
