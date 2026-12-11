import { describe, expect, it } from "vitest";
import { mapCreateError } from "./create-error";
import { trackerSteps } from "./steps";

const states = (status: string) => trackerSteps(status).map((s) => s.state);

describe("trackerSteps", () => {
  it("a draft has nothing submitted yet", () =>
    expect(states("applied")).toEqual(["current", "todo", "todo"]));
  it("in review and needs-info are both the review step", () => {
    expect(states("kyc_pending")).toEqual(["done", "current", "todo"]);
    expect(states("kyc_info_needed")).toEqual(["done", "current", "todo"]);
  });
  it("every decided status is complete", () => {
    for (const s of ["approved", "rejected", "live", "warned", "on_hold", "suspended", "closed"]) {
      expect(states(s)).toEqual(["done", "done", "done"]);
    }
  });
  it("keeps the three steps in order", () => {
    expect(trackerSteps("applied").map((s) => s.key)).toEqual([
      "submitted",
      "inReview",
      "decision",
    ]);
  });
});

describe("mapCreateError", () => {
  it.each([
    ["forbidden", "forbidden"],
    ["not_authenticated", "forbidden"],
    ["already_has_store", "alreadyHasStore"],
    ["invalid_input", "invalid"],
    [
      "Could not find the function api.create_seller_application(p_display_name) in the schema cache",
      "unavailable",
    ],
    ["TypeError: Failed to fetch", "network"],
    ["boom", "unknown"],
  ])("%s -> %s", (message, key) => expect(mapCreateError(new Error(message))).toBe(key));
  it("treats a non-error as unknown", () => expect(mapCreateError(undefined)).toBe("unknown"));
});
