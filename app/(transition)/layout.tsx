import type { ReactNode } from "react";

export default function TransitionLayout({
  children,
  overlay,
}: {
  children: ReactNode;
  overlay: ReactNode;
}): ReactNode {
  return (
    <>
      {children}
      {overlay}
    </>
  );
}
