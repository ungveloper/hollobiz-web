"use client";

import ToolsContent from "@/app/_components/tools-content";
import ToolsListItem from "@/app/_components/tools-list-item";
import { TOOLS_NAVS } from "@/app/_data/tools-navs";
import { Input } from "@/app/_shadcn/components/ui/input";
import { Search } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

export default function ToolsList(): ReactNode {
  const [query, setQuery] = useState("");

  const normalizedQuery = query.trim().toLowerCase();

  const groups = TOOLS_NAVS.map((group) => ({
    ...group,
    items: group.items.filter(
      (item) =>
        group.label.toLowerCase().includes(normalizedQuery) ||
        item.label.toLowerCase().includes(normalizedQuery),
    ),
  })).filter((group) => group.items.length > 0);

  return (
    <ToolsContent
      id="tools-list"
      title="모든 도구 보기"
      headerAction={
        <div
          className={`relative w-full
            xl:w-64`}
        >
          <Search
            aria-hidden="true"
            className={`absolute top-1/2 left-3 size-4 -translate-y-1/2 pointer-events-none text-muted-foreground`}
          />

          <Input
            type="search"
            aria-label="도구 검색"
            placeholder="도구 검색"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={`rounded-full pl-9`}
          />
        </div>
      }
    >
      {/* 도구 목록 */}
      <div className={`-mx-2 flex flex-col gap-8`}>
        {groups.map((group) => (
          <section key={group.label} className={`flex flex-col gap-4`}>
            <div
              className={`px-2 pb-2 flex items-center justify-between gap-3`}
            >
              <h2
                className={`min-h-7 flex items-center gap-1.5 text-lg font-medium leading-6`}
              >
                {group.label}
              </h2>
            </div>

            <ul
              className={`grid grid-cols-1 gap-x-6 gap-y-2
                xl:grid-cols-2`}
            >
              {group.items.map((item) => (
                <li key={item.href} className={`min-w-0`}>
                  <ToolsListItem item={item} />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>

      <div className="h-[500vh]"></div>

      {groups.length === 0 && (
        <p className={`text-sm text-muted-foreground`}>검색 결과가 없습니다.</p>
      )}
    </ToolsContent>
  );
}
