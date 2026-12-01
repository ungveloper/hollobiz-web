import HeaderNavItem from "@/app/_components/common-header-nav-item";
import { HeaderNavs } from "@/app/_data/header-navs";
import type { ReactNode } from "react";

export default function CommonHeader(): ReactNode {
  return (
    <header
      id={`common-header`}
      className="fixed left-0 top-0 z-50 w-screen h-20 bg-amber-600 overflow-hidden"
    >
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
