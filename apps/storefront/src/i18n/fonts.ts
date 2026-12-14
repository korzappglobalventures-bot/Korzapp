import { Noto_Sans, Noto_Sans_Devanagari } from "next/font/google";

// docs/DESIGN.md 1.6: Noto Sans for Latin, Noto Sans Devanagari for Hindi, self-hosted by next/font.
// Both files are preloaded on every page, on purpose: every page draws Devanagari (the "हिन्दी"
// language switch) and the rupee sign, and globals.css puts the Devanagari face FIRST in the stack
// so those glyphs come from this one 118 KB file instead of two lazy ones (the Devanagari subset
// inside "Noto Sans", 97 KB, and its latin-ext file, 164 KB, which is what the rupee sign pulls in).
// Latin letters and digits are not in this face's unicode-range, so they still use Noto Sans.
export const latin = Noto_Sans({ subsets: ["latin"], display: "swap", variable: "--font-latin" });
export const devanagari = Noto_Sans_Devanagari({
  subsets: ["devanagari"],
  display: "swap",
  variable: "--font-devanagari",
});
