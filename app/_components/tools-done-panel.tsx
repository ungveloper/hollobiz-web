"use client";

import { TOOLS_NAVS, type ToolsNavItem } from "@/app/_data/tools-navs";
import { setPendingImage } from "@/app/_lib/image-handoff";
import { Button } from "@/app/_shadcn/components/ui/button";
import { ArrowRight, CircleCheck, Star } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useSyncExternalStore } from "react";

// 도구마다 다음에 쓰기 좋은 도구(이어서 하기). 없으면 같은 분류의 다른 도구를 보여준다.
const NEXT_TOOLS: Record<string, readonly string[]> = {
  "/tools/image-crop": ["/tools/image-resize", "/tools/image-compress"],
  "/tools/image-resize": ["/tools/image-compress", "/tools/image-crop"],
  "/tools/image-compress": ["/tools/image-convert", "/tools/image-resize"],
  "/tools/image-convert": ["/tools/image-compress", "/tools/image-crop"],
  "/tools/image-rotate": ["/tools/image-crop", "/tools/image-compress"],
  "/tools/image-watermark": ["/tools/image-compress", "/tools/image-resize"],
};

const ALL_TOOLS: readonly ToolsNavItem[] = TOOLS_NAVS.flatMap((group) => group.items);

export function relatedTools(currentHref: string): ToolsNavItem[] {
  const preferred = (NEXT_TOOLS[currentHref] ?? [])
    .map((href) => ALL_TOOLS.find((tool) => tool.href === href))
    .filter((tool): tool is ToolsNavItem => tool !== undefined);
  const group = TOOLS_NAVS.find((g) =>
    g.items.some((tool: ToolsNavItem) => tool.href === currentHref),
  );
  const sameGroup = (group?.items ?? []).filter(
    (tool: ToolsNavItem) =>
      tool.href !== currentHref && !preferred.includes(tool),
  );
  return [...preferred, ...sameGroup].slice(0, 3);
}

// 즐겨찾기 단축키 안내(맥은 ⌘, 그 외 Ctrl, 휴대폰은 메뉴)
function bookmarkHint(): string {
  const nav = window.navigator;
  if (/Android|iPhone|iPad|iPod/i.test(nav.userAgent)) {
    return "브라우저 메뉴에서 '즐겨찾기' 또는 '홈 화면에 추가'를 눌러 두시면 다음에 바로 찾으실 수 있어요.";
  }
  const mac = /Mac/i.test(nav.platform || nav.userAgent);
  return `${mac ? "⌘" : "Ctrl"} + D 를 누르면 즐겨찾기에 추가돼요. 다음에도 바로 찾아오실 수 있어요.`;
}
const noop = () => () => {};

export default function ToolsDonePanel({
  currentHref,
  message,
  result,
  onSaveAgain,
  onRestart,
}: {
  currentHref: string;
  message: string;
  result: File | null; // 다음 도구로 넘길 결과 이미지
  onSaveAgain: () => void;
  onRestart: () => void;
}): ReactNode {
  const router = useRouter();
  const hint = useSyncExternalStore(noop, bookmarkHint, () => "");
  const tools = relatedTools(currentHref);

  const carry = (href: string) => {
    if (result) setPendingImage(result);
    router.push(href);
  };

  return (
    <div className="flex flex-col gap-6" data-slot="tools-done-panel">
      <div
        className="flex items-start gap-3 rounded-xl bg-muted p-4"
        role="status"
      >
        <CircleCheck className="mt-0.5 size-6 shrink-0 text-primary" aria-hidden />
        <div className="flex flex-col gap-1">
          <p className="text-base font-semibold">{message}</p>
          <p className="text-sm text-muted-foreground">
            다운로드 폴더를 확인해 보세요. 저장이 안 됐다면 아래 버튼으로 다시 저장할 수 있어요.
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Button type="button" size="lg" variant="outline" className="h-12 text-base" onClick={onSaveAgain}>
          한 번 더 저장하기
        </Button>
        <Button type="button" size="lg" variant="ghost" className="h-12 text-base" onClick={onRestart}>
          다른 사진으로 처음부터
        </Button>
      </div>

      {tools.length > 0 && (
        <div className="flex flex-col gap-3">
          <h3 className="text-lg font-semibold">이어서 이런 것도 해 보세요</h3>
          <ul className="grid gap-3">
            {tools.map((tool) => {
              const Icon = tool.icon;
              const canCarry = result !== null && tool.href.startsWith("/tools/image-");
              return (
                <li
                  key={tool.href}
                  className="flex flex-col gap-3 rounded-xl border border-border p-4 sm:flex-row sm:items-center"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <span className="flex min-w-0 flex-col">
                      <span className="font-medium">{tool.label}</span>
                      <span className="text-sm text-muted-foreground">{tool.description}</span>
                    </span>
                  </div>
                  {canCarry ? (
                    <Button type="button" className="h-11 text-base" onClick={() => carry(tool.href)}>
                      이 사진으로 이어서 하기
                      <ArrowRight data-icon="inline-end" />
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      className="h-11 text-base"
                      render={<Link href={tool.href} />}
                      nativeButton={false}
                    >
                      열어 보기
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <Link href="/tools/list" className="text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground">
            모든 도구 보기
          </Link>
        </div>
      )}

      {hint && (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <Star className="mt-0.5 size-4 shrink-0" aria-hidden />
          {hint}
        </p>
      )}
    </div>
  );
}
