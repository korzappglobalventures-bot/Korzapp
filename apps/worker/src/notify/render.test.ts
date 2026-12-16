import { describe, expect, it } from "vitest";
import { renderTemplate, RenderError, sanitizeValue } from "./render.js";

describe("renderTemplate", () => {
  it("fills every declared placeholder", () => {
    expect(
      renderTemplate("Order {{order_no}} from {{shop}}.", ["order_no", "shop"], {
        order_no: "KZ-100",
        shop: "Asha Crafts",
      }),
    ).toBe("Order KZ-100 from Asha Crafts.");
  });
  it("accepts a number and ignores an extra value", () => {
    expect(renderTemplate("No {{n}}", ["n"], { n: 42, extra: "x" })).toBe("No 42");
  });
  it("refuses a missing, empty or non-scalar value instead of sending a hole", () => {
    for (const v of [{}, { shop: "" }, { shop: "   " }, { shop: { a: 1 } }, { shop: null }]) {
      expect(() => renderTemplate("Hi {{shop}}", ["shop"], v)).toThrow(RenderError);
    }
    try {
      renderTemplate("Hi {{shop}}", ["shop"], {});
    } catch (e) {
      expect((e as RenderError).code).toBe("template_vars_missing");
    }
  });
  it("does not expand a placeholder that arrives inside a value (single pass)", () => {
    const out = renderTemplate("A {{a}} B {{b}}", ["a", "b"], { a: "{{b}}", b: "BEE" });
    expect(out).toBe("A { {b} } B BEE");
    expect(out).not.toMatch(/\{\{/);
  });
  it("neutralises links, line breaks and control characters in free text", () => {
    expect(sanitizeValue("Visit http://evil.example/x now")).toBe("Visit [link] now");
    expect(sanitizeValue("see WWW.evil.example")).toBe("see [link]");
    expect(sanitizeValue("a\r\nb\u0000c d")).toBe("a b c d");
  });
  it("cuts a long value and refuses an over-long message", () => {
    expect(sanitizeValue("x".repeat(200)).length).toBe(60);
    const body = "{{a}}".repeat(1) + "y".repeat(990);
    expect(() => renderTemplate(body + "z".repeat(50), ["a"], { a: "ok" })).toThrow(/too long/);
  });
  it("keeps Hindi text intact", () => {
    expect(renderTemplate("ऑर्डर {{order_no}} पक्का", ["order_no"], { order_no: "KZ-7" })).toBe(
      "ऑर्डर KZ-7 पक्का",
    );
  });
});
