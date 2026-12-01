export const TOOLS_NAVS = [
  {
    label: "업무 도구",
    items: [{ label: "전체 도구", href: "/tools" }],
  },
  {
    label: "이미지",
    items: [
      { label: "이미지 자르기", href: "/tools/image-crop" },
      { label: "이미지 크기 조절", href: "/tools/image-resize" },
    ],
  },
] as const;
