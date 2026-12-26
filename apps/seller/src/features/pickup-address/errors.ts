/** Keys under "delivery.pickupAddress.errors". Raw server text is never shown. */
export type PickupAddressErrorKey =
  "network" | "stale" | "invalid" | "notActive" | "locationNotServed" | "unknown";

export function mapPickupAddressError(error: unknown): PickupAddressErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "stale_version":
      return "stale";
    case "invalid_input":
      return "invalid";
    case "seller_not_active":
      return "notActive";
    case "location_not_served":
      return "locationNotServed";
  }
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}
