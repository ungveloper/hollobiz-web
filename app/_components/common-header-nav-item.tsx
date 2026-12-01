import { HeaderNavItemType } from "@/app/_data/header-navs";
import Link from "next/link";
import type { ReactNode } from "react";

export default function HeaderNavItem({
  item,
}: {
  item: HeaderNavItemType;
}): ReactNode {
  const { label, href, isAvailable, children } = item;

  return (
    <li>
      {isAvailable ? (
        <Link href={href}>{label}</Link>
      ) : (
        <span aria-disabled="true">{label}</span>
      )}
      {children && children.length > 0 && (
        <ul>
          {children.map((child) => (
            <HeaderNavItem key={child.href} item={child} />
          ))}
        </ul>
      )}
    </li>
  );
}
