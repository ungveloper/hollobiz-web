import CommonFooter from "@/app/_components/common-footer";
import CommonHeader from "@/app/_components/common-header";
import HomeFirst from "@/app/_components/home-first";
import HomeSecond from "@/app/_components/home-second";
import HomeThird from "@/app/_components/home-third";
import type { ReactNode } from "react";

export default function HomePage(): ReactNode {
  return (
    <>
      <CommonHeader />

      <main id="home">
        <HomeFirst id="home-first" />
        <HomeSecond id="home-second" />
        <HomeThird id="home-third" />
      </main>

      <CommonFooter />
    </>
  );
}
