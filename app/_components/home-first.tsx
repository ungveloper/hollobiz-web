import type { ReactNode } from "react";

export default function HomeFirst({ id }: { id: string }): ReactNode {
  return (
    <section id={id} className={`w-full h-156 bg-amber-100`}>
      <p>first</p>
    </section>
  );
}
