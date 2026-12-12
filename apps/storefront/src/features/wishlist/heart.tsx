"use client";

import { Heart } from "@korza/ui";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { setSaved } from "./actions";
import { useWishlist } from "./provider";

export type HeartLabels = {
  /** Constant accessible name ("Save X to your wishlist"); the state is carried by aria-pressed, not by changing the name. */
  label: string;
  /** Visible text for the "inline" variant. */
  text: string;
  announceSaved: string;
  announceRemoved: string;
  error: string;
  full: string;
};

/**
 * Save-to-wishlist toggle. A real <button aria-pressed>: pressed = saved. Optimistic, reverted if the server refuses.
 * A signed-out tap sends the visitor to sign in and back to this page; nothing is saved for a guest.
 */
export function WishlistHeart({
  productId,
  labels,
  loginPath,
  variant = "card",
}: {
  productId: string;
  labels: HeartLabels;
  /** Locale-prefixed /login path. */
  loginPath: string;
  variant?: "card" | "inline";
}) {
  const { ids, ensureLoaded, setLocal } = useWishlist();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    ensureLoaded();
  }, [ensureLoaded]);

  const saved = ids.has(productId);

  function toggle() {
    const next = !saved;
    setMessage(null);
    setLocal(productId, next);
    startTransition(async () => {
      const res = await setSaved(productId, next);
      if (res.status === "ok") {
        setMessage(next ? labels.announceSaved : labels.announceRemoved);
        return;
      }
      setLocal(productId, !next); // put it back: the server did not change anything
      if (res.status === "signed_out") {
        // read at click time: useSearchParams/usePathname would force every static shop page to stream
        const here = window.location.pathname + window.location.search;
        router.push(`${loginPath}?next=${encodeURIComponent(here)}`);
        return;
      }
      setMessage(res.code === "wishlist_full" ? labels.full : labels.error);
    });
  }

  const isError = message === labels.error || message === labels.full;
  const icon = <Heart aria-hidden="true" className={`size-5 ${saved ? "fill-current" : ""}`} />;
  return (
    <span
      className={
        variant === "card" ? "relative block" : "relative inline-flex flex-col items-start"
      }
    >
      <button
        type="button"
        aria-pressed={saved}
        aria-label={variant === "card" ? labels.label : undefined}
        aria-busy={pending}
        onClick={toggle}
        className={
          variant === "card"
            ? "inline-flex size-11 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:text-destructive"
            : "inline-flex min-h-11 items-center gap-2 rounded-md border border-border bg-background px-4 text-base font-medium hover:bg-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring aria-pressed:text-destructive"
        }
      >
        {icon}
        {variant === "inline" ? <span>{labels.text}</span> : null}
      </button>
      {/* Heard by assistive technology after each change; shown to everyone only when something went wrong. */}
      <span
        role="status"
        className={
          isError
            ? variant === "card"
              ? "absolute right-0 top-12 z-10 w-44 rounded-md bg-destructive px-2 py-1 text-sm text-destructive-foreground"
              : "mt-1 text-sm text-destructive"
            : "sr-only"
        }
      >
        {message}
      </span>
    </span>
  );
}
