import { ReactNode } from "react";

export default function TemplatesThird({ id }: { id: string }): ReactNode {
  return (
    <section id={id} className={`w-screen h-600 bg-amber-100`}>
      <p>third</p>
    </section>
  );
}
