import localFont from "next/font/local";

export const paperlogy = localFont({
  src: [
    { path: "../_fonts/paperlogy/900.woff2", weight: "900" },
    { path: "../_fonts/paperlogy/800.woff2", weight: "800" },
    { path: "../_fonts/paperlogy/700.woff2", weight: "700" },
    { path: "../_fonts/paperlogy/600.woff2", weight: "600" },
    { path: "../_fonts/paperlogy/500.woff2", weight: "500" },
    { path: "../_fonts/paperlogy/400.woff2", weight: "400" },
    { path: "../_fonts/paperlogy/300.woff2", weight: "300" },
    { path: "../_fonts/paperlogy/200.woff2", weight: "200" },
    { path: "../_fonts/paperlogy/100.woff2", weight: "100" },
  ],
  style: "normal",
  variable: "--font-paperlogy",
  display: "swap",
  preload: true,
});
