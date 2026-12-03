import type { ToolsNavItem } from "@/app/_data/tools-navs";
import { ChevronRight } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

export default function ToolsListItem({
  item,
}: {
  item: ToolsNavItem;
}): ReactNode {
  const Icon = item.icon;

  return (
    <Link
      href={item.href}
      className={`group p-2 w-full min-w-0 flex items-center gap-3 rounded-2xl text-base select-none transition-colors
        hover:bg-foreground/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset`}
    >
      {/* 도구 로고 및 아이콘 */}
      <div
        className={`size-9 shrink-0 flex items-center justify-center overflow-hidden rounded-lg border border-border bg-background`}
      >
        {item.logo ? (
          <Image
            src={item.logo}
            alt=""
            width={36}
            height={36}
            className={`size-full object-contain`}
          />
        ) : (
          <Icon aria-hidden="true" className={`size-5`} />
        )}
      </div>

      {/* 도구 이름 및 설명 */}
      <div className={`min-w-0 flex-1 flex flex-col justify-center gap-0.5`}>
        <span className={`font-medium truncate`}>{item.label}</span>

        <span
          className={`text-sm text-muted-foreground leading-relaxed line-clamp-1`}
        >
          {item.description}
        </span>
      </div>

      {/* 도구 이동 아이콘 */}
      <ChevronRight
        aria-hidden="true"
        className={`size-4 shrink-0 text-muted-foreground transition-colors group-hover:text-foreground`}
      />
    </Link>
  );
}
