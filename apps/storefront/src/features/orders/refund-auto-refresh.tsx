"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const REFRESH_MS = 15_000;

/**
 * Renders nothing. While `active` (some refund is still initiated or pending) it re-fetches the
 * server-rendered order page every 15 seconds with `router.refresh()`; when the refunds settle the
 * page re-renders with `active={false}`, the effect cleans up and polling stops. No websockets.
 */
export function RefundAutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => router.refresh(), REFRESH_MS);
    return () => clearInterval(id);
  }, [active, router]);
  return null;
}
