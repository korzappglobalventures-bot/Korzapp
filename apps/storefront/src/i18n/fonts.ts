import { Noto_Sans, Noto_Sans_Devanagari } from "next/font/google";

// docs/DESIGN.md 1.6: Noto Sans for Latin, Noto Sans Devanagari for Hindi, self-hosted by next/font.
export const latin = Noto_Sans({ subsets: ["latin"], display: "swap", variable: "--font-latin" });
export const devanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  display: "swap",
  variable: "--font-devanagari",
});
