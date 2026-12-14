import { describe, expect, it } from "vitest";
import { parsePin, readBrowserPin } from "./address-pin";

describe("parsePin", () => {
  it("accepts a point in India and rounds the accuracy", () => {
    expect(parsePin(26.913, 75.7873, 12.6)).toEqual({ lat: 26.913, lng: 75.7873, accuracyM: 13 });
  });
  it("accepts form strings and a missing accuracy", () => {
    expect(parsePin("26.913", "75.7873")).toEqual({ lat: 26.913, lng: 75.7873, accuracyM: null });
    expect(parsePin("26.913", "75.7873", "")).toEqual({
      lat: 26.913,
      lng: 75.7873,
      accuracyM: null,
    });
  });
  it("accepts the far corners of the box (Andaman, Ladakh, Gujarat, Arunachal)", () => {
    expect(parsePin(11.6, 92.7)).not.toBeNull();
    expect(parsePin(34.1, 77.6)).not.toBeNull();
    expect(parsePin(23.0, 68.2)).not.toBeNull();
    expect(parsePin(28.2, 97.0)).not.toBeNull();
  });
  it.each([
    [0, 0],
    [Number.NaN, 75.7],
    [26.9, Number.NaN],
    [Number.POSITIVE_INFINITY, 75.7],
    [26.9, Number.NEGATIVE_INFINITY],
    [40, 75.7],
    [26.9, 60],
    [-26.9, 75.7],
    ["abc", "75.7"],
    [null, 75.7],
    [undefined, undefined],
  ])("rejects %s, %s", (lat, lng) => {
    expect(parsePin(lat, lng)).toBeNull();
  });
  it("rejects a negative or non-finite accuracy", () => {
    expect(parsePin(26.9, 75.7, -1)).toBeNull();
    expect(parsePin(26.9, 75.7, Number.NaN)).toBeNull();
    expect(parsePin(26.9, 75.7, "x")).toBeNull();
  });
});

type Ok = (p: { coords: { latitude: number; longitude: number; accuracy: number } }) => void;
type Fail = (e: { code: number }) => void;
const fake = (run: (ok: Ok, fail: Fail) => void) =>
  ({ getCurrentPosition: (ok: Ok, fail: Fail) => run(ok, fail) }) as unknown as Geolocation;

describe("readBrowserPin", () => {
  it("returns the pin from a position", async () => {
    const r = await readBrowserPin(
      fake((ok) => ok({ coords: { latitude: 26.913, longitude: 75.7873, accuracy: 20 } })),
    );
    expect(r).toEqual({ ok: true, pin: { lat: 26.913, lng: 75.7873, accuracyM: 20 } });
  });
  it("refuses a position outside India", async () => {
    const r = await readBrowserPin(
      fake((ok) => ok({ coords: { latitude: 51.5, longitude: -0.1, accuracy: 20 } })),
    );
    expect(r).toEqual({ ok: false, reason: "invalid" });
  });
  it("refuses (0,0), a common bogus fix", async () => {
    const r = await readBrowserPin(
      fake((ok) => ok({ coords: { latitude: 0, longitude: 0, accuracy: 20 } })),
    );
    expect(r).toEqual({ ok: false, reason: "invalid" });
  });
  it.each([
    [1, "denied"],
    [2, "unavailable"],
    [3, "timeout"],
  ])("maps error code %s to %s", async (code, reason) => {
    const r = await readBrowserPin(fake((_ok, fail) => fail({ code })));
    expect(r).toEqual({ ok: false, reason });
  });
  it("says unsupported when the browser has no geolocation", async () => {
    expect(await readBrowserPin(undefined)).toEqual({ ok: false, reason: "unsupported" });
  });
});
