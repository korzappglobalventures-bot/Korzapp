export type MakerErrorKey =
  | "network"
  | "forbidden"
  | "notApproved"
  | "requestOpen"
  | "evidenceMissing"
  | "invalidInput"
  | "photoType"
  | "photoTooLarge"
  | "photoFailed"
  | "unknown";

/** Maps a thrown error (server code or a photo problem) to a message key. Anything unrecognised that looks like a dropped connection is "network". */
export function mapMakerError(error: unknown): MakerErrorKey {
  const message = error instanceof Error ? error.message : "";
  switch (message) {
    case "forbidden":
    case "not_authenticated":
    case "not_found":
      return "forbidden";
    case "not_approved":
      return "notApproved";
    case "request_open":
      return "requestOpen";
    case "evidence_missing":
      return "evidenceMissing";
    case "invalid_input":
    case "idempotency_conflict":
      return "invalidInput";
    case "type":
      return "photoType";
    case "too_large":
      return "photoTooLarge";
    case "decode":
    case "canvas":
      return "photoFailed";
  }
  return /fetch|network|load failed|timeout/i.test(message) || message === ""
    ? "network"
    : "unknown";
}
