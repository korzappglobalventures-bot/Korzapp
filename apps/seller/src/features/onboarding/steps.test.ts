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
  it("a positive decision is complete", () => {
    for (const s of ["approved", "live", "warned", "on_hold", "suspended"]) {
      expect(states(s)).toEqual(["done", "done", "done"]);
    }
  });
  it("a refusal or a closed application ends at a stopped decision, never a tick", () => {
    expect(states("rejected")).toEqual(["done", "done", "failed"]);
    expect(states("closed")).toEqual(["done", "done", "failed"]);
    expect(trackerSteps("rejected")[2]!.label).toBe("notApproved");
    expect(trackerSteps("closed")[2]!.label).toBe("closed");
  });
  it("a draft asks for the submission instead of saying it is submitted", () => {
    expect(trackerSteps("applied")[0]!.label).toBe("submitNow");
    expect(trackerSteps("kyc_pending")[0]!.label).toBe("submitted");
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
