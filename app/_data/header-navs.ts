export type HeaderNavItemType = {
  label: string;
  href: string;
  isAvailable: boolean;
  children?: readonly HeaderNavItemType[];
};

export const HeaderNavs: readonly HeaderNavItemType[] = [
  { label: "업무 도구", href: "/tools", isAvailable: false },
  {
    label: "템플릿",
    href: "/templates",
    isAvailable: false,
    children: [
      { label: "노션", href: "/templates/notion", isAvailable: false },
    ],
  },
  {
    label: "시스템",
    href: "/systems",
    isAvailable: false,
    children: [
      { label: "AI 서비스", href: "/apps", isAvailable: false },
      { label: "맞춤 솔루션", href: "/solutions", isAvailable: false },
    ],
  },
  { label: "고객사례", href: "/cases", isAvailable: false },
  {
    label: "리소스",
    href: "/resources",
    isAvailable: false,
    children: [
      {
        label: "인사이트",
        href: "/blog",
        isAvailable: false,
        children: [
          {
            label: "사업 시작",
            href: "/blog/business-start",
            isAvailable: false,
          },
          {
            label: "사업 운영",
            href: "/blog/business-operations",
            isAvailable: false,
          },
          {
            label: "업무 효율화",
            href: "/blog/productivity",
            isAvailable: false,
          },
          {
            label: "AI·자동화",
            href: "/blog/ai-automation",
            isAvailable: false,
          },
          { label: "노션 활용", href: "/blog/notion", isAvailable: false },
          {
            label: "직장인 부업",
            href: "/blog/side-business",
            isAvailable: false,
          },
        ],
      },
      {
        label: "활용 가이드",
        href: "/guides",
        isAvailable: false,
        children: [
          { label: "업무 도구", href: "/guides/tools", isAvailable: false },
          { label: "템플릿", href: "/guides/templates", isAvailable: false },
          { label: "시스템 도입", href: "/guides/systems", isAvailable: false },
        ],
      },
      {
        label: "고객 지원",
        href: "/support",
        isAvailable: false,
        children: [
          {
            label: "시작하기",
            href: "/support/getting-started",
            isAvailable: false,
          },
          { label: "자주 묻는 질문", href: "/support/faq", isAvailable: false },
          {
            label: "기술 지원",
            href: "/support/technical-support",
            isAvailable: false,
          },
          { label: "문의하기", href: "/contact", isAvailable: false },
        ],
      },
    ],
  },
];
