import {
  Crop,
  FileDown,
  Repeat2,
  RotateCw,
  Scaling,
  Type,
  type LucideIcon,
} from "lucide-react";

export type ToolsNavItem = {
  label: string;
  description: string;
  href: string;
  icon: LucideIcon;
  logo?: string;
};

export const TOOLS_NAVS = [
  {
    label: "이미지",
    items: [
      {
        label: "이미지 자르기",
        description: "원하는 영역만 선택하여 이미지를 자릅니다.",
        href: "/tools/image-crop",
        icon: Crop,
      },
      {
        label: "이미지 크기 조절",
        description: "이미지를 원하는 크기로 변경합니다.",
        href: "/tools/image-resize",
        icon: Scaling,
      },
      {
        label: "이미지 용량 줄이기",
        description: "화질은 지키고 파일 용량만 가볍게 줄입니다.",
        href: "/tools/image-compress",
        icon: FileDown,
      },
      {
        label: "이미지 형식 바꾸기",
        description: "PNG, JPG, WebP 형식으로 바꿉니다.",
        href: "/tools/image-convert",
        icon: Repeat2,
      },
      {
        label: "이미지 돌리기·뒤집기",
        description: "누운 사진을 바로 세우거나 거울처럼 뒤집습니다.",
        href: "/tools/image-rotate",
        icon: RotateCw,
      },
      {
        label: "이미지에 글자 넣기",
        description: "가게 이름이나 연락처를 워터마크로 넣습니다.",
        href: "/tools/image-watermark",
        icon: Type,
      },
    ],
  },
] as const satisfies readonly {
  label: string;
  items: readonly ToolsNavItem[];
}[];

// 실제 대화 저장 및 복원 연동 전 구조 확인용 예시
export const RECENT_CHAT_PREVIEWS = [
  { id: "preview-1", title: "지난달 마케팅 이미지 검색" },
  { id: "preview-2", title: "이미지 크기 조절 방법" },
  { id: "preview-3", title: "업무 자료 및 에셋 분류" },
  { id: "preview-4", title: "마케팅 콘텐츠 초안 작성" },
] as const;
