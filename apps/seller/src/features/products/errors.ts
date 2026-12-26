/** Keys under "products.errors". Raw server text is never shown. */
export type ProductErrorKey =
  | "network"
  | "notFound"
  | "notEditable"
  | "stale"
  | "invalid"
  | "duplicateSku"
  | "duplicateBarcode"
  | "incomplete"
  | "invalidState"
  | "tooManyImages"
  | "tooManyFields"
  | "fieldTypeUnsupported"
  | "imageType"
  | "imageTooLarge"
  | "noWarehouse"
  | "notActive"
  | "forbidden"
  | "brandTaken"
  | "brandLimit"
  | "deleteWasPublished"
  | "deleteHasOrders"
  | "deleteInCart"
  | "deleteHasStock"
  | "deleteHasReferences"
  | "unknown";

export function mapProductError(error: unknown): ProductErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "not_found":
      return "notFound";
    case "not_editable":
      return "notEditable";
    case "stale_version":
      return "stale";
    case "invalid_input":
    case "no_stock_for_made_to_order":
      return "invalid";
    case "duplicate_sku":
      return "duplicateSku";
    case "duplicate_barcode":
      return "duplicateBarcode";
    case "incomplete":
      return "incomplete";
    case "invalid_state":
      return "invalidState";
    case "too_many_images":
      return "tooManyImages";
    case "too_many_fields":
      return "tooManyFields";
    case "customisation_type_unsupported":
      return "fieldTypeUnsupported";
    case "no_warehouse":
      return "noWarehouse";
    case "forbidden":
      return "forbidden";
    case "brand_name_taken":
      return "brandTaken";
    case "brand_limit":
      return "brandLimit";
    case "was_published":
      return "deleteWasPublished";
    case "has_orders":
      return "deleteHasOrders";
    case "in_cart":
      return "deleteInCart";
    case "has_stock_history":
      return "deleteHasStock";
    case "has_references":
      return "deleteHasReferences";
    case "seller_not_active":
      return "notActive";
  }
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}

/** "499" or "499.5" or "499.50" to paise; anything else is null. */
export function rupeesToPaise(input: string): number | null {
  const m = /^(\d{1,9})(?:\.(\d{1,2}))?$/.exec(input.trim());
  if (!m) return null;
  return Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
}

export function paiseToRupees(paise: number): string {
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return rest === 0 ? String(rupees) : `${rupees}.${String(rest).padStart(2, "0")}`;
}

/** djb2: stable for equal input. An idempotency key is a form id plus this, so a retry of the same input reuses the key. */
export function hashOf(value: unknown): string {
  let h = 5381;
  for (const ch of JSON.stringify(value)) h = ((h * 33) ^ ch.charCodeAt(0)) >>> 0;
  return h.toString(16);
}
