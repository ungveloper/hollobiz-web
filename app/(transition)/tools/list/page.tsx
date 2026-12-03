import ToolsInner from "@/app/_components/tools-inner";
import { TOOLS_NAVS } from "@/app/_data/tools-navs";
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "모든 도구 보기",
  robots: { index: false, follow: false },
};

export default function ToolsList(): ReactNode {
  return (
    <ToolsInner>
      <section id="tools-list" className={`pt-(--tools-header-height)`}>
        <h1 className={`font-semibold text-2xl`}>모든 도구 보기</h1>
        {TOOLS_NAVS.map((group) => (
          <div key={group.label}>
            <h2>{group.label}</h2>
            <ul>
              {group.items.map((item) => (
                <li key={item.href}>
                  <Link href={item.href}>{item.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>
    </ToolsInner>
  );
}
