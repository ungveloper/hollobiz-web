import type { ReactNode } from "react";

export default function Intro(): ReactNode {
  return (
    <section id="home-intro">
      <h1>Home-Intro</h1>

      <p className={`font-thin text-2xl`}>페이퍼로지 100 Thin</p>
      <p className={`font-extralight text-2xl`}>페이퍼로지 200 ExtraLight</p>
      <p className={`font-light text-2xl`}>페이퍼로지 300 Light</p>
      <p className={`font-normal text-2xl`}>페이퍼로지 400 Regular</p>
      <p className={`font-medium text-2xl`}>페이퍼로지 500 Medium</p>
      <p className={`font-semibold text-2xl`}>페이퍼로지 600 SemiBold</p>
      <p className={`font-bold text-2xl`}>페이퍼로지 700 Bold</p>
      <p className={`font-extrabold text-2xl`}>페이퍼로지 800 ExtraBold</p>
      <p className={`font-black text-2xl`}>페이퍼로지 900 Black</p>
    </section>
  );
}
