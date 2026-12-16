import { describe, expect, it } from "vitest";
import { bpsToPercent, errorKey, percentToBps, rupeesToPaise, startOfDayIst } from "./helpers";

describe("percentToBps", () => {
  it("turns a percentage into whole basis points without floats", () => {
    expect(percentToBps("1.5")).toBe(150);
    expect(percentToBps("0.01")).toBe(1);
    expect(percentToBps("0")).toBe(0);
    expect(percentToBps("50")).toBe(5000);
    expect(percentToBps(" 12.34 ")).toBe(1234);
    expect(percentToBps("1.1")).toBe(110);
  });
  it("refuses anything outside 0 to 50 percent or with odd text", () => {
    for (const bad of ["", " ", "50.01", "51", "100", "-1", "1.234", "1,5", "abc", "1.", ".5"]) {
      expect(percentToBps(bad), bad).toBeNull();
    }
  });
});

describe("bpsToPercent", () => {
  it("shows basis points as a percentage", () => {
    expect(bpsToPercent(150)).toBe("1.5%");
    expect(bpsToPercent(100)).toBe("1%");
    expect(bpsToPercent(1)).toBe("0.01%");
    expect(bpsToPercent(5)).toBe("0.05%");
    expect(bpsToPercent(5000)).toBe("50%");
    expect(bpsToPercent(1234)).toBe("12.34%");
  });
});

describe("rupeesToPaise", () => {
  it("turns rupees into integer paise", () => {
    expect(rupeesToPaise("250")).toBe(25000);
    expect(rupeesToPaise("99.5")).toBe(9950);
    expect(rupeesToPaise("0.01")).toBe(1);
    expect(rupeesToPaise("499.99")).toBe(49999);
  });
  it("refuses blanks, signs and more than two decimals", () => {
    for (const bad of ["", "-5", "1.234", "1,000", "abc", "1."]) {
      expect(rupeesToPaise(bad), bad).toBeNull();
    }
  });
});

describe("dates and errors", () => {
  it("means the start of the day in India", () => {
    expect(startOfDayIst("2027-01-05")).toBe("2027-01-05T00:00:00+05:30");
  });
  it("maps server codes to a message key", () => {
    expect(errorKey("maker_checker")).toBe("maker_checker");
    expect(errorKey("not_authenticated")).toBe("forbidden");
    expect(errorKey("Failed to fetch")).toBe("network");
    expect(errorKey("weird")).toBe("unknown");
  });
});
