import { describe, expect, it } from "vitest";
import { ShapeError } from "../../lib/rpc";
import { snapshotTitle } from "./title";

describe("snapshotTitle", () => {
  it("takes a plain string as is", () => {
    expect(snapshotTitle("Brass Diya Set of 4")).toBe("Brass Diya Set of 4");
  });
  it("reads the English value of a stored snapshot, then the Hindi one", () => {
    expect(snapshotTitle({ en: "Brass Diya Set of 4" })).toBe("Brass Diya Set of 4");
    expect(snapshotTitle({ en: "", hi: "पीतल के दीये" })).toBe("पीतल के दीये");
    expect(snapshotTitle({ hi: "पीतल के दीये" })).toBe("पीतल के दीये");
  });
  it("rejects anything else as a shape error, never a guess", () => {
    for (const bad of [null, undefined, 42, [], {}, { en: 5 }]) {
      expect(() => snapshotTitle(bad)).toThrow(ShapeError);
    }
  });
});
