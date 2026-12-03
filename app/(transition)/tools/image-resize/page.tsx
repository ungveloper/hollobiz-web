import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 크기 조절",
  robots: { index: false, follow: false },
};

export default function ToolsImageResize(): ReactNode {
  return (
    <>
      <section id="tools-image-resize" className={`pt-(--tools-header-height)`}>
        <h1 className={`font-semibold text-2xl`}>ToolsImageResize</h1>
      </section>
    </>
  );
}
