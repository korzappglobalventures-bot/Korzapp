import { useState } from "react";

/**
 * Typed-but-unsaved form values, kept in memory for this page visit so that moving between the onboarding steps does not wipe what the seller
 * typed. Nothing is written to storage; a reload clears it, and a successful save of a step clears that step's values.
 */
const drafts = new Map<string, string>();

export function useDraft(
  sellerId: string,
  name: string,
  initial: string,
): [string, (v: string) => void] {
  const key = `${sellerId}:${name}`;
  const [value, setValue] = useState(() => drafts.get(key) ?? initial);
  return [
    value,
    (next: string) => {
      drafts.set(key, next);
      setValue(next);
    },
  ];
}

export function clearDrafts(sellerId: string, names: string[]): void {
  for (const n of names) drafts.delete(`${sellerId}:${n}`);
}

/** Everything typed and unsaved is forgotten (used when the seller signs out, and by tests). */
export function resetDrafts(): void {
  drafts.clear();
}
