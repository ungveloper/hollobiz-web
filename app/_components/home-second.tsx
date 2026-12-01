import { TOOLS_TRANSITION } from "@/app/_data/tools-transition";
import Link from "next/link";
import type { ReactNode } from "react";

export default function HomeSecond({ id }: { id: string }): ReactNode {
  return (
    <section id={id}>
      <Link
        href="/tools"
        prefetch={true}
        scroll={false}
        aria-label="업무 도구"
        data-tools-entry
        style={{ borderRadius: TOOLS_TRANSITION.radius }}
        className={`mx-auto max-w-330 w-full h-132 block overflow-hidden bg-amber-300
        focus-visible:ring-2`}
      />
    </section>
  );
}
