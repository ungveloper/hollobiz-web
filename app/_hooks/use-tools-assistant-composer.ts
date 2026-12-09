"use client";

import type { RefObject } from "react";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

const EXPAND_TRIGGER_ROWS = 5;
const MAX_ROWS = 9;
const EXPANDED_MAX_ROWS = 26;

const ROW_HEIGHT = 24;
const COMPOSER_CHROME_HEIGHT = 62;
const MOBILE_BOTTOM_MARGIN = 24;
const INTRO_RESERVED_HEIGHT = 80;

// 모바일 확대 높이 비율 (956px 기준 768px)
const MOBILE_EXPANDED_RATIO = 768 / 956;

export function useToolsAssistantComposer(
  sectionRef: RefObject<HTMLElement | null>,
  hasControls = false,
) {
  const [message, setMessage] = useState("");
  const [isExpanded, setIsExpanded] = useState(false);

  const [measurement, setMeasurement] = useState({
    viewportHeight: 0,
    sectionHeight: 0,
    singleHeight: ROW_HEIGHT,
    wideHeight: ROW_HEIGHT,
    paddedHeight: ROW_HEIGHT,
    isDesktop: false,
    isMobile: false,
  });

  const singleMeasureRef = useRef<HTMLTextAreaElement>(null);
  const wideMeasureRef = useRef<HTMLTextAreaElement>(null);
  const paddedMeasureRef = useRef<HTMLTextAreaElement>(null);

  // Never commit input geometry while the native IME is composing.
  // Consecutive Korean compositionend/start events can occur in one task.
  const composingRef = useRef(false);
  const scheduleMeasureRef = useRef<(() => void) | null>(null);
  const setCompositionActive = useCallback((active: boolean) => {
    if (!hasControls) return;
    composingRef.current = active;
    if (!active) scheduleMeasureRef.current?.();
  }, [hasControls]);

  // 관리자 모바일 입력창은 기본 1줄과 독립적인 하단 버튼 행을 사용한다.
  const isMobileWithControls = hasControls && measurement.isMobile;
  const minRows = 1;

  // 전체 화면 높이
  const viewportHeight = measurement.viewportHeight;

  // 모바일 확대 시 전체 Composer 높이
  const mobileExpandedHeight = Math.round(
    viewportHeight * MOBILE_EXPANDED_RATIO,
  );

  // 확대 상태에서 실제 입력 영역에 할당할 높이
  const expandedInputHeight = measurement.sectionHeight
    ? Math.max(
        minRows * ROW_HEIGHT,
        measurement.isDesktop
          ? Math.min(
              EXPANDED_MAX_ROWS,
              Math.floor(
                (measurement.sectionHeight -
                  COMPOSER_CHROME_HEIGHT -
                  MOBILE_BOTTOM_MARGIN) /
                  ROW_HEIGHT,
              ),
            ) * ROW_HEIGHT
          : Math.min(
              mobileExpandedHeight,
              measurement.sectionHeight - MOBILE_BOTTOM_MARGIN,
            ) - COMPOSER_CHROME_HEIGHT,
      )
    : EXPANDED_MAX_ROWS * ROW_HEIGHT;

  // 확대 상태에서 표시할 수 있는 최대 줄 수
  const expandedRows = Math.min(
    EXPANDED_MAX_ROWS,
    Math.max(minRows, Math.floor(expandedInputHeight / ROW_HEIGHT)),
  );

  // 일반 상태에서 표시할 수 있는 최대 줄 수
  const normalRows = measurement.sectionHeight
    ? Math.min(
        MAX_ROWS,
        Math.max(
          minRows,
          Math.floor(
            (measurement.sectionHeight -
              COMPOSER_CHROME_HEIGHT -
              MOBILE_BOTTOM_MARGIN -
              INTRO_RESERVED_HEIGHT) /
              ROW_HEIGHT,
          ),
        ),
      )
    : MAX_ROWS;

  // 일반 상태의 여러 줄 입력 여부
  const normalMultiline =
    isMobileWithControls || measurement.singleHeight > ROW_HEIGHT + 1;

  // 현재 여러 줄 입력 여부
  const isMultiline = isExpanded || normalMultiline;

  // 확대 버튼 표시 여부
  const normalExpandable =
    normalMultiline &&
    measurement.wideHeight >= EXPAND_TRIGGER_ROWS * ROW_HEIGHT - 1 &&
    expandedRows > normalRows;

  const isExpandable = isExpanded || normalExpandable;

  const maxRows = isExpanded ? expandedRows : normalRows;

  // pr-10 적용에 따른 추가 줄바꿈까지 높이에 반영
  const normalInputHeight = Math.max(
    Math.min(
      normalExpandable ? measurement.paddedHeight : measurement.wideHeight,
      normalRows * ROW_HEIGHT,
    ),
    Math.min(hasControls ? minRows : 2, normalRows) * ROW_HEIGHT,
  );

  // 현재 입력 영역의 높이
  const composerInputHeight = isExpanded
    ? expandedInputHeight
    : normalInputHeight;

  // 모바일의 기본 버튼 행 높이는 최초 CSS 렌더링부터 적용한다.
  const normalMobileComposerHeight = normalInputHeight + COMPOSER_CHROME_HEIGHT;

  // 일반 상태의 Composer 전체 높이
  const normalComposerHeight = normalMultiline
    ? normalMobileComposerHeight
    : COMPOSER_CHROME_HEIGHT - 8;

  // 입력 내용 및 화면 크기에 따른 높이 측정
  useLayoutEffect(() => {
    const section = sectionRef.current;
    const single = singleMeasureRef.current;
    const wide = wideMeasureRef.current;
    const padded = paddedMeasureRef.current;

    const header = section
      ?.closest<HTMLElement>('[data-slot="sidebar-inset"]')
      ?.querySelector<HTMLElement>(
        '[data-slot="tools-header"], [data-slot="admin-header"]',
      );

    if (!single || !wide || !padded) return;

    const desktopMedia = window.matchMedia("(min-width: 80rem)");
    const mobileMedia = window.matchMedia("(width < 48rem)");

    const measure = () => {
      if (
        (!(hasControls && mobileMedia.matches) && !single.clientWidth) ||
        !wide.clientWidth ||
        !padded.clientWidth
      ) {
        return;
      }

      const viewportHeight = section
        ? section.clientHeight
        : window.innerHeight;

      const headerHeight = header?.offsetHeight ?? 0;

      const next = {
        viewportHeight,
        sectionHeight: Math.max(0, viewportHeight - headerHeight),
        singleHeight: single.scrollHeight,
        wideHeight: wide.scrollHeight,
        paddedHeight: padded.scrollHeight,
        isDesktop: desktopMedia.matches,
        isMobile: mobileMedia.matches,
      };

      setMeasurement((prev) =>
        prev.viewportHeight === next.viewportHeight &&
        prev.sectionHeight === next.sectionHeight &&
        prev.singleHeight === next.singleHeight &&
        prev.wideHeight === next.wideHeight &&
        prev.paddedHeight === next.paddedHeight &&
        prev.isDesktop === next.isDesktop &&
        prev.isMobile === next.isMobile
          ? prev
          : next,
      );
    };

    // Only the controls-enabled composer defers geometry. Keep the original
    // synchronous measurement path for /tools and other default instances.
    let frame: number | null = null;
    const scheduleMeasure = () => {
      if (!hasControls) {
        measure();
        return;
      }
      if (composingRef.current || frame !== null) return;
      frame = window.requestAnimationFrame(() => {
        frame = null;
        if (composingRef.current) return;
        // Commit in the checked frame, not in a later concurrent render that
        // might overlap the next compositionstart. Never called in an effect.
        flushSync(measure);
      });
    };
    scheduleMeasureRef.current = hasControls ? scheduleMeasure : null;
    scheduleMeasure();

    const observer = new ResizeObserver(scheduleMeasure);

    if (section) {
      observer.observe(section);
    } else {
      window.addEventListener("resize", scheduleMeasure);
    }

    if (header) {
      observer.observe(header);
    }

    observer.observe(single);
    observer.observe(wide);
    observer.observe(padded);

    desktopMedia.addEventListener("change", scheduleMeasure);
    mobileMedia.addEventListener("change", scheduleMeasure);
    document.fonts.addEventListener("loadingdone", scheduleMeasure);

    return () => {
      if (frame !== null) window.cancelAnimationFrame(frame);
      scheduleMeasureRef.current = null;
      observer.disconnect();

      if (!section) {
        window.removeEventListener("resize", scheduleMeasure);
      }

      desktopMedia.removeEventListener("change", scheduleMeasure);
      mobileMedia.removeEventListener("change", scheduleMeasure);
      document.fonts.removeEventListener("loadingdone", scheduleMeasure);
    };
  }, [message, sectionRef, hasControls]);

  return {
    message,
    setMessage,
    setCompositionActive,
    isExpanded,
    setIsExpanded,
    singleMeasureRef,
    wideMeasureRef,
    paddedMeasureRef,
    expandedRows,
    minRows,
    isMobileWithControls,
    isMultiline,
    isExpandable,
    maxRows,
    composerInputHeight,
    normalComposerHeight,
    normalMobileComposerHeight,
  };
}
