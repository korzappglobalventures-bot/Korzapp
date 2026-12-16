import type { GpsFix } from "./schema";

export const MAX_RETURN_PHOTOS = 5;
export const QC_NOTES_MIN = 3;
export const QC_NOTES_MAX = 500;
const GPS_TIMEOUT_MS = 8000;

/** The phone's position, or null when the seller says no, the device has none, or it takes too long. A missing fix never blocks a hand-over. */
export function currentPosition(): Promise<GpsFix | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) =>
        resolve({
          lat: p.coords.latitude,
          lng: p.coords.longitude,
          accuracy_m: Math.max(0, Math.round(p.coords.accuracy)),
        }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: GPS_TIMEOUT_MS, maximumAge: 30_000 },
    );
  });
}

export const isValidCode = (code: string) => /^[0-9]{6}$/.test(code);

export type QcCheck = "ok" | "notes" | "photo";

/** The checks the server also makes, so the seller is told before sending: fail needs notes of 3 to 500 characters and at least one photo. Pass notes are optional but, when given, within the same limits. */
export function checkQc(a: {
  outcome: "pass" | "fail";
  notes: string;
  photoCount: number;
}): QcCheck {
  const n = a.notes.trim().length;
  if (a.outcome === "fail") {
    if (n < QC_NOTES_MIN || n > QC_NOTES_MAX) return "notes";
    if (a.photoCount < 1) return "photo";
    return "ok";
  }
  return n > QC_NOTES_MAX || (n > 0 && n < QC_NOTES_MIN) ? "notes" : "ok";
}

/** Only lines with something to put back; each quantity clamped to 0..line quantity. A fail restocks nothing. */
export function buildRestock(
  lines: { order_item_id: string; qty: number }[],
  chosen: Record<string, number>,
): { order_item_id: string; qty: number }[] {
  return lines
    .map((l) => ({
      order_item_id: l.order_item_id,
      qty: Math.min(l.qty, Math.max(0, Math.trunc(chosen[l.order_item_id] ?? 0))),
    }))
    .filter((l) => l.qty > 0);
}
