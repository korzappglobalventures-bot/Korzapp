import type { ReactNode } from "react";
import { Card } from "../ui/card";

/**
 * The page frame for sign-in on every surface: brand mark, one card, an optional footer (language
 * switch). Mobile-first; the card is centred from `md` up. Renders the page's `<main>` landmark,
 * which is the target of the skip link the app provides.
 */
export function AuthShell({
  brand,
  footer,
  children,
}: {
  brand: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 py-6 md:justify-center md:py-12">
      <div className="mb-6">{brand}</div>
      <main id="main-content" tabIndex={-1} className="outline-none">
        <Card className="p-5 md:p-8">{children}</Card>
      </main>
      {footer ? (
        <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div>
      ) : null}
    </div>
  );
}
