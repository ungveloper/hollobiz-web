"use client";

import {
  TOOLS_ENTRY_SELECTOR,
  TOOLS_TRANSITION,
} from "@/app/_data/tools-transition";
import { animate } from "motion";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { useLayoutEffect, useRef } from "react";

const FULL_CLIP = "inset(0px 0px 0px 0px round 0px)";

function getVisibleEntry(): HTMLElement | null {
  const entry = document.querySelector<HTMLElement>(TOOLS_ENTRY_SELECTOR);
  return entry && entry.getClientRects().length > 0 ? entry : null;
}

// The dialog always occupies the viewport. Only its visible region changes,
// so the real Tools UI is never stretched or scaled.
function getEntryClip(dialog: HTMLDialogElement): string | null {
  const entry = getVisibleEntry();
  if (!entry) return null;

  const source = entry.getBoundingClientRect();
  const target = dialog.getBoundingClientRect();
  const top = Math.max(source.top - target.top, 0);
  const right = Math.max(target.right - source.right, 0);
  const bottom = Math.max(target.bottom - source.bottom, 0);
  const left = Math.max(source.left - target.left, 0);

  if (top + bottom >= target.height || left + right >= target.width) {
    return null;
  }

  const radius = Math.min(
    parseFloat(getComputedStyle(entry).borderTopLeftRadius) || 0,
    (target.width - left - right) / 2,
    (target.height - top - bottom) / 2,
  );

  return `inset(${top}px ${right}px ${bottom}px ${left}px round ${radius}px)`;
}

export default function ToolsOverlay({
  header,
  footer,
  children,
}: {
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}): ReactNode {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const animationRef = useRef<ReturnType<typeof animate> | null>(null);
  const isClosing = useRef(false);
  const isActive = useRef(false);
  const colorAnimationRef = useRef<Animation | null>(null);
  const entryColorRef = useRef("#fff");

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    // The root-scoped interceptor may also match navigation from a tool page.
    // Without the visible home card, use the canonical route instead of a modal.
    const entry = getVisibleEntry();
    if (!entry) {
      window.location.replace("/tools");
      return;
    }

    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    const previousGutter = root.style.scrollbarGutter;
    const previousFocus = document.activeElement;
    const previousScrollX = window.scrollX;
    const previousScrollY = window.scrollY;

    // Keep scrollbar space while the page behind the dialog is locked.
    if (window.innerWidth > root.clientWidth) {
      root.style.scrollbarGutter = "stable";
    }
    root.style.overflow = "hidden";
    isActive.current = true;
    isClosing.current = false;

    dialog.showModal();
    const entryClip = getEntryClip(dialog);
    entryColorRef.current = entry
      ? getComputedStyle(entry).backgroundColor
      : "#fff";
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    const startClip = reduceMotion || !entryClip ? FULL_CLIP : entryClip;
    dialog.style.clipPath = startClip;
    dialog.style.visibility = "visible";
    closeRef.current?.focus({ preventScroll: true });

    if (startClip !== FULL_CLIP) {
      colorAnimationRef.current = dialog.animate(
        [
          { backgroundColor: entryColorRef.current },
          { backgroundColor: "#fff" },
        ],
        {
          duration: TOOLS_TRANSITION.duration * 1000,
          easing: `cubic-bezier(${TOOLS_TRANSITION.ease.join(",")})`,
          fill: "both",
        },
      );
      animationRef.current = animate(
        dialog,
        { clipPath: [startClip, FULL_CLIP] },
        {
          duration: TOOLS_TRANSITION.duration,
          ease: [...TOOLS_TRANSITION.ease],
        },
      );
    }

    return () => {
      isActive.current = false;
      isClosing.current = false;
      animationRef.current?.stop();
      animationRef.current = null;
      colorAnimationRef.current?.cancel();
      colorAnimationRef.current = null;
      if (dialog.open) dialog.close();
      dialog.style.visibility = "hidden";
      root.style.overflow = previousOverflow;
      root.style.scrollbarGutter = previousGutter;
      // Focus and scroll are restored only when the background still exists.
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
      if (getVisibleEntry()) {
        window.scrollTo({
          left: previousScrollX,
          top: previousScrollY,
          behavior: "instant",
        });
      }
    };
  }, []);

  async function handleClose() {
    if (isClosing.current || !isActive.current) return;
    isClosing.current = true;
    const dialog = dialogRef.current;
    if (
      !dialog ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      router.back();
      return;
    }

    // Recalculate after resize; if the original entry is offscreen, close normally.
    const targetClip = getEntryClip(dialog);
    if (!targetClip) {
      router.back();
      return;
    }

    animationRef.current?.stop();
    const currentColor = getComputedStyle(dialog).backgroundColor;
    colorAnimationRef.current?.cancel();
    colorAnimationRef.current = dialog.animate(
      [
        { backgroundColor: currentColor },
        { backgroundColor: entryColorRef.current },
      ],
      {
        duration: TOOLS_TRANSITION.closeDuration * 1000,
        easing: `cubic-bezier(${TOOLS_TRANSITION.ease.join(",")})`,
        fill: "both",
      },
    );
    const closingAnimation = animate(
      dialog,
      { clipPath: targetClip },
      {
        duration: TOOLS_TRANSITION.closeDuration,
        ease: [...TOOLS_TRANSITION.ease],
      },
    );
    animationRef.current = closingAnimation;
    try {
      await closingAnimation;
    } catch {
      // Navigation or unmount may cancel the animation.
      if (!isActive.current || animationRef.current !== closingAnimation)
        return;
    }
    if (isActive.current && animationRef.current === closingAnimation) {
      router.back();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      id="tools-overlay"
      aria-label="업무 도구"
      onCancel={(event) => {
        event.preventDefault();
        void handleClose();
      }}
      style={{ visibility: "hidden" }}
      className={`fixed inset-0 m-0 max-w-none max-h-none w-full h-full p-0 overflow-hidden bg-white text-gray-950
      backdrop:bg-transparent`}
    >
      {header}
      <div className={`w-full h-full ${header ? "pt-20" : ""} flex flex-col overflow-y-auto overscroll-contain`}>
        <button
          ref={closeRef}
          type="button"
          onClick={() => void handleClose()}
          className={`absolute z-30 right-4 ${header ? "top-24" : "top-4"} h-8 px-3 inline-flex items-center justify-center rounded-md text-sm font-medium text-foreground\n          hover:bg-muted\n          focus-visible:ring-2`}
        >
          닫기
        </button>

        {children}
        {footer}
      </div>
    </dialog>
  );
}
