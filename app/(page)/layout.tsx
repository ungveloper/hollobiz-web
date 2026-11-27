import CommonFooter from "@/app/_components/common-footer";
import CommonHeader from "@/app/_components/common-header";
import { paperlogy } from "@/app/_lib/font-paperlogy";
import "@/app/_styles/globals.css";

// export const metadata: Metadata = SITE_METADATA;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="ko" className={`${paperlogy.variable} antialiased`}>
      <body>
        <CommonHeader />
        <main>{children}</main>
        <CommonFooter />
      </body>
    </html>
  );
}
