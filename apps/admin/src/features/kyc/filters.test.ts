import { describe, expect, it } from "vitest";
import { activeStatus, parseKycSearch } from "./filters";

describe("kyc search", () => {
  it("keeps only a known non-default status", () => {
    expect(parseKycSearch({ status: "kyc_info_needed" })).toEqual({ status: "kyc_info_needed" });
    expect(parseKycSearch({ status: "approved" })).toEqual({ status: "approved" });
    expect(parseKycSearch({ status: "kyc_pending" })).toEqual({});
    expect(parseKycSearch({ status: "draft" })).toEqual({});
    expect(parseKycSearch({ status: 5 })).toEqual({});
    expect(parseKycSearch({})).toEqual({});
  });
  it("defaults to the review tab", () => {
    expect(activeStatus({})).toBe("kyc_pending");
    expect(activeStatus({ status: "rejected" })).toBe("rejected");
  });
});
