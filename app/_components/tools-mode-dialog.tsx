"use client";

import {
  saveToolsMode,
  useToolsMode,
  type ToolsMode,
} from "@/app/_hooks/use-tools-mode";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/_shadcn/components/ui/alert-dialog";
import { Footprints, LayoutGrid } from "lucide-react";
import type { ReactNode } from "react";

const CHOICES: readonly {
  mode: ToolsMode;
  icon: typeof Footprints;
  title: string;
  description: string;
}[] = [
  {
    mode: "guided",
    icon: Footprints,
    title: "차근차근 하나씩",
    description: "한 번에 한 가지만 물어보고 안내해 드려요. 처음이시라면 추천해요.",
  },
  {
    mode: "all",
    icon: LayoutGrid,
    title: "한 화면에서 모두 보기",
    description: "모든 설정을 한 화면에 펼쳐 놓고 빠르게 작업해요.",
  },
];

// 처음 업무 도구에 들어오면 화면 방식을 고르게 한다. 고른 값은 이 브라우저에 기억된다.
export default function ToolsModeDialog(): ReactNode {
  const mode = useToolsMode();

  return (
    <AlertDialog open={mode === null}>
      <AlertDialogContent className="max-w-[calc(100%-2rem)] sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle className="text-lg">
            어떤 방식이 편하세요?
          </AlertDialogTitle>
          <AlertDialogDescription>
            고르신 방식은 이 브라우저에 기억해 둘게요. 화면 위쪽 버튼으로 언제든 바꾸실 수 있어요.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-3">
          {CHOICES.map(({ mode: value, icon: Icon, title, description }) => (
            <button
              key={value}
              type="button"
              onClick={() => saveToolsMode(value)}
              className="flex items-start gap-3 rounded-xl border border-border p-4 text-left transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <Icon className="mt-0.5 size-6 shrink-0" aria-hidden />
              <span className="flex flex-col gap-1">
                <span className="text-base font-semibold">{title}</span>
                <span className="text-sm text-muted-foreground">{description}</span>
              </span>
            </button>
          ))}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
