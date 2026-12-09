import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Korza",
  description: "Korza -- a local multi-vendor marketplace for India.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  // lang="en" placeholder; /hi/ locale routing arrives with next-intl in M1 (docs/05-system-design.md 8.3).
  return (
    <html lang="en">
      <body className="bg-background text-foreground">{children}</body>
    </html>
  );
}
