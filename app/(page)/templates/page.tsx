import CommonFooter from "@/app/_components/common-footer";
import CommonHeader from "@/app/_components/common-header";
import TemplatesFirst from "@/app/_components/templates-first";
import TemplatesSecond from "@/app/_components/templates-second";
import TemplatesThird from "@/app/_components/templates-third";
import type { ReactNode } from "react";

export default function TemplatesPage(): ReactNode {
  return (
    <>
      <CommonHeader />

      <main id="home">
        <TemplatesFirst id="home-first" />
        <TemplatesSecond id="home-second" />
        <TemplatesThird id="home-third" />
      </main>

      <CommonFooter />
    </>
  );
}
