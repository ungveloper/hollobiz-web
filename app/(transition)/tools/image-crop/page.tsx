import type { Metadata } from "next";
import type { ReactNode } from "react";

export const metadata: Metadata = {
  title: "이미지 자르기",
  robots: { index: false, follow: false },
};

export default function ToolsImageCrop(): ReactNode {
  return (
    <>
      <section id="tools-image-crop" className={`pt-(--tools-header-height)`}>
        <h1 className={`font-semibold text-2xl`}>ToolsImageCrop</h1>
      </section>
    </>
  );
}
