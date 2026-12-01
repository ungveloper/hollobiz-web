import { paperlogy } from "@/app/_lib/font-paperlogy";
import "@/app/_styles/globals.css";
import type { ReactNode } from "react";

export default function RootLayout({
  children,
}: {
  children: ReactNode;
}): ReactNode {
  return (
    <html lang="ko" className={`${paperlogy.variable} antialiased`}>
      <body>{children}</body>
    </html>
  );
}

/* 
💥 index page.tsx는 아래 경로로!
app/(transition)/page.tsx
*/
