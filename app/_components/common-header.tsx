import HeaderNavItem from "@/app/_components/common-header-nav-item";
import { HeaderNavs } from "@/app/_data/header-navs";
import type { ReactNode } from "react";

export default function CommonHeader(): ReactNode {
  return (
    <header id="common-header">
      <nav aria-label="주 메뉴">
        <ul>
          {HeaderNavs.map((item) => (
            <HeaderNavItem key={item.href} item={item} />
          ))}
        </ul>
      </nav>
    </header>
  );
}
