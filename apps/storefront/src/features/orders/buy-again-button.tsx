"use client";

import { Button } from "@korza/ui";
import { useFormStatus } from "react-dom";

/** Submit button of the buy-again form. Disabled while it runs, so a double tap cannot add everything twice. */
export function BuyAgainButton({
  label,
  pendingLabel,
  ariaLabel,
}: {
  label: string;
  pendingLabel: string;
  ariaLabel: string;
}) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="outline" disabled={pending} aria-label={ariaLabel}>
      {pending ? pendingLabel : label}
    </Button>
  );
}
