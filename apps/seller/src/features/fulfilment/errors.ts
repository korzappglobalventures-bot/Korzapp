/** Keys under "fulfilment.errors". Raw server text is never shown. */
export type FulfilmentErrorKey =
  | "network"
  | "notFound"
  | "invalidState"
  | "packProofRequired"
  | "modeNotSupported"
  | "imageType"
  | "invalid"
  | "codeNotIssued"
  | "unknown";

export function mapFulfilmentError(error: unknown): FulfilmentErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "not_found":
      return "notFound";
    case "invalid_state":
      return "invalidState";
    case "pack_proof_required":
      return "packProofRequired";
    case "mode_not_supported":
      return "modeNotSupported";
    case "invalid_input":
      return "invalid";
    case "code_not_issued":
      return "codeNotIssued";
    case "type":
      return "imageType";
  }
  return /fetch|network|load failed|timeout/i.test(message) ? "network" : "unknown";
}
