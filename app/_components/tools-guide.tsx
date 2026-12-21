"use client";

import { Button } from "@/app/_shadcn/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/app/_shadcn/components/ui/sheet";
import { CircleHelp } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";

// 도구 제목 오른쪽의 "사용 방법" 버튼. 누르면 오른쪽 패널(모바일은 전체 폭)로 안내를 연다.
export default function ToolsGuide({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}): ReactNode {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <CircleHelp data-icon="inline-start" />
        사용 방법
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent
          side="right"
          className="data-[side=right]:w-full data-[side=right]:max-w-none data-[side=right]:sm:max-w-xl"
        >
          <SheetHeader className="pr-12">
            <SheetTitle className="text-lg">{title} 사용 방법</SheetTitle>
            <SheetDescription>처음이시라면 천천히 읽어 보세요.</SheetDescription>
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-8">{children}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}
