import type { NavItem } from "@/app/_types/header-nav-item";
import Link from "next/link";
import type { ReactNode } from "react";

type HeaderNavItemProps = {
  item: NavItem;
};

export default function HeaderNavItem({ item }: HeaderNavItemProps): ReactNode {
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
