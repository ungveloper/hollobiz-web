import type { ReactNode } from "react";

export default function HomeThird({ id }: { id: string }): ReactNode {
  return (
    <section id={id} className={`w-full h-600 bg-amber-100`}>
      <p>third</p>
    </section>
  );
}
