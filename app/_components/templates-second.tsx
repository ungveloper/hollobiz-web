import { ReactNode } from "react";

export default function TemplatesSecond({ id }: { id: string }): ReactNode {
  return (
    <section id={id} className={`w-screen h-156 bg-amber-100`}>
      <p>second</p>
    </section>
  );
}
