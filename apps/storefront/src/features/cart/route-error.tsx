"use client";

import { getMessages, type Locale } from "@korza/i18n";
import { buttonVariants, EmptyState } from "@korza/ui";
import { usePathname } from "next/navigation";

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
  const m = getMessages(locale, [namespace])[namespace].error;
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
