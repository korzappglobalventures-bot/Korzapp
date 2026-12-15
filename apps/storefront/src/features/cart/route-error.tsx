"use client";

import type { Locale } from "@korza/i18n";
import { error as enCheckoutError } from "@korza/i18n/locales/en/checkout.json";
import { error as hiCheckoutError } from "@korza/i18n/locales/hi/checkout.json";
import { error as enOrdersError } from "@korza/i18n/locales/en/orders.json";
import { error as hiOrdersError } from "@korza/i18n/locales/hi/orders.json";
import { buttonVariants, EmptyState } from "@korza/ui";
import { usePathname } from "next/navigation";

// Direct JSON imports, not the `@korza/i18n` barrel, which would put every app's messages in the browser.
const errors = {
  en: { checkout: enCheckoutError, orders: enOrdersError },
  hi: { checkout: hiCheckoutError, orders: hiOrdersError },
} as const;

/** Route error UI for cart, checkout and orders: says what happened and what to do next. */
export function SignedInErrorView({
  namespace,
  reset,
}: {
  namespace: "checkout" | "orders";
  reset: () => void;
}) {
  const pathname = usePathname() ?? "/";
  const locale: Locale = pathname === "/hi" || pathname.startsWith("/hi/") ? "hi" : "en";
  const m = errors[locale][namespace];
  return (
    <div className="mx-auto max-w-2xl px-4 py-12">
      <EmptyState
        role="alert"
        title={m.title}
        hint={m.hint}
        action={
          <button type="button" onClick={reset} className={buttonVariants()}>
            {m.retry}
          </button>
        }
      />
    </div>
  );
}
