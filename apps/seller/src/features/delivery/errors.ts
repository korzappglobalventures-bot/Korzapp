/** Keys under "delivery.errors". Raw server text is never shown. */
export type DeliveryErrorKey =
  | "network"
  | "stale"
  | "invalid"
  | "feeAboveCap"
  | "feeRequired"
  | "hoursRequired"
  | "noWarehouse"
  | "notActive"
  | "unknown";

export function mapDeliveryError(error: unknown): DeliveryErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "stale_version":
      return "stale";
    case "invalid_input":
      return "invalid";
    case "fee_above_cap":
      return "feeAboveCap";
    case "fee_required":
      return "feeRequired";
    case "pickup_hours_required":
      return "hoursRequired";
    case "no_warehouse":
      return "noWarehouse";
    case "seller_not_active":
      return "notActive";
  }
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}
