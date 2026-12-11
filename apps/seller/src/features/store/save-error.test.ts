import { describe, expect, it } from "vitest";
import { StoreApiError } from "./api";
import { LogoError } from "./logo";
import { mapSaveError } from "./save-error";

describe("mapSaveError", () => {
  it.each([
    [new StoreApiError("stale_version"), "stale"],
    [new StoreApiError("forbidden"), "forbidden"],
    [new StoreApiError("not_found"), "forbidden"],
    [new StoreApiError("seller_not_editable"), "notEditable"],
    [new StoreApiError("invalid_input"), "invalid"],
    [new StoreApiError("TypeError: Failed to fetch"), "network"],
    [new TypeError("Load failed"), "network"],
    [new StoreApiError("something nobody planned for"), "unknown"],
    [new Error("boom"), "unknown"],
    [new LogoError("type"), "logoType"],
    [new LogoError("too_large"), "logoFailed"],
    [new LogoError("decode"), "logoFailed"],
    ["not an error object", "unknown"],
  ] as const)("%s -> %s", (error, key) => {
    expect(mapSaveError(error)).toBe(key);
  });
});
