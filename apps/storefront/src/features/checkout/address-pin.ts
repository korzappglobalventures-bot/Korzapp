// The optional "pin my delivery spot" step of the address form. Pure helpers, no React and no server code, so
// the form (browser) and the server action share one validator and the logic is unit-tested.
// The point comes from the browser's own location, not from a geocoder (no vendor is chosen, PHASES P0-15).
// It is only a good drop-off point if the customer is at the delivery address when they tap the button.
// The database repeats these checks (api.save_address, migration 0091); this module keeps the form honest.

export type Pin = { lat: number; lng: number; accuracyM: number | null };

// A box around India, not a border: it keeps out the obvious mistakes ((0,0), another continent) and nothing finer.
// Same numbers as api.save_address.
const LAT_MIN = 6.0;
const LAT_MAX = 37.6;
const LNG_MIN = 68.0;
const LNG_MAX = 97.6;
const ACCURACY_MAX_M = 1_000_000;

/** A validated pin, or null for anything not finite, not inside the box, or with a nonsense accuracy. */
export function parsePin(lat: unknown, lng: unknown, accuracyM?: unknown): Pin | null {
  const la = typeof lat === "string" ? Number(lat) : lat;
  const ln = typeof lng === "string" ? Number(lng) : lng;
  if (typeof la !== "number" || typeof ln !== "number") return null;
  if (!Number.isFinite(la) || !Number.isFinite(ln)) return null;
  if (la < LAT_MIN || la > LAT_MAX || ln < LNG_MIN || ln > LNG_MAX) return null;
  let acc: number | null = null;
  if (accuracyM !== undefined && accuracyM !== null && accuracyM !== "") {
    const a = typeof accuracyM === "string" ? Number(accuracyM) : accuracyM;
    if (typeof a !== "number" || !Number.isFinite(a) || a < 0 || a > ACCURACY_MAX_M) return null;
    acc = Math.round(a);
  }
  return { lat: la, lng: ln, accuracyM: acc };
}

export type PinFailure = "denied" | "unavailable" | "timeout" | "unsupported" | "invalid";
export type PinResult = { ok: true; pin: Pin } | { ok: false; reason: PinFailure };

type GeoLike = Pick<Geolocation, "getCurrentPosition">;

/** One location fix from the browser, as a promise that never rejects. */
export function readBrowserPin(geo: GeoLike | undefined | null): Promise<PinResult> {
  if (!geo) return Promise.resolve({ ok: false, reason: "unsupported" });
  return new Promise((resolve) => {
    geo.getCurrentPosition(
      (p) => {
        const pin = parsePin(p.coords.latitude, p.coords.longitude, p.coords.accuracy);
        resolve(pin ? { ok: true, pin } : { ok: false, reason: "invalid" });
      },
      (e) => {
        // 1 = permission denied, 3 = timeout, 2 (and anything else) = position unavailable
        resolve({
          ok: false,
          reason: e.code === 1 ? "denied" : e.code === 3 ? "timeout" : "unavailable",
        });
      },
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 },
    );
  });
}
