"use client";

import { buttonVariants, EmptyState } from "@korza/ui";
import { useStatusStrings } from "../catalog/status-strings";

// The words come from the shop layout (status-strings.tsx), never from a message file: a client
// import of a message file ships both languages, and precompiled messages are not plain text.

/** Route error UI for cart, checkout and orders: says what happened and what to do next. */
export function SignedInErrorView({
  namespace,
  reset,
}: {
  namespace: "checkout" | "orders";
  reset: () => void;
}) {
  const m = useStatusStrings().signedIn[namespace];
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
