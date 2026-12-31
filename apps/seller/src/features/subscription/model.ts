/** Turns the server's machine code into a message key under sellerSubscription.errors. */
export function mapSubscriptionError(
  error: unknown,
): "network" | "state" | "invalid" | "notFound" | "unknown" {
  const m = error instanceof Error ? error.message : "";
  switch (m) {
    case "invalid_state":
      return "state";
    case "invalid_input":
    case "seller_selection_required":
      return "invalid";
    case "not_found":
      return "notFound";
  }
  return /fetch|network|load failed|timeout/i.test(m) ? "network" : "unknown";
}
