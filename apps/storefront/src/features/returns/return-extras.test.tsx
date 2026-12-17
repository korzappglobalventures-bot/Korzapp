import { getMessages } from "@korza/i18n";
import { createTranslator } from "next-intl";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("../../lib/rpc", () => ({}));

import { parsePickupCode, parseRefund } from "./api";
import { refundView } from "./core";
import { PickupCodePanel, RefundPanel, RiderPickupLine } from "./return-extras";
import type { RefundInfo } from "./types";

const tr = (locale: "en" | "hi") =>
  createTranslator({ locale, messages: getMessages(locale, ["returns"]), namespace: "returns" });
const refund = (o: Partial<RefundInfo>): RefundInfo => ({
  state: "none",
  amountPaise: null,
  dueAt: null,
  trigger: null,
  processedAt: null,
  ...o,
});

describe("parsing", () => {
  it("reads the code and drops anything that is not six digits", () => {
    expect(parsePickupCode({ code: "123456", attempts_left: 4 })).toEqual({
      code: "123456",
      attemptsLeft: 4,
      lockedUntil: null,
    });
    expect(parsePickupCode(null)).toBeNull();
    expect(parsePickupCode({ code: "12ab56" })).toBeNull();
    expect(parsePickupCode({ attempts_left: 3 })).toBeNull();
  });
  it("reads the refund and never invents a promise", () => {
    expect(parseRefund(undefined).state).toBe("none");
    expect(parseRefund({ state: "weird" }).state).toBe("manual");
    expect(
      parseRefund({ state: "pending", amount_paise: 4900, due_at: "2026-12-20T00:00:00Z" }),
    ).toMatchObject({ state: "pending", amountPaise: 4900, dueAt: "2026-12-20T00:00:00Z" });
    expect(parseRefund({ state: "processed", amount_paise: -1 }).amountPaise).toBeNull();
  });
});

describe("refundView", () => {
  it("covers every state", () => {
    expect(refundView(refund({}), "qc_passed").kind).toBe("starts_after_check");
    expect(refundView(refund({}), "return_picked_up").kind).toBe("starts_after_check");
    expect(refundView(refund({}), "return_requested").kind).toBe("hidden");
    expect(refundView(refund({ state: "initiated" }), "qc_passed").kind).toBe("on_its_way");
    expect(refundView(refund({ state: "processed" }), "refunded").kind).toBe("done");
    expect(refundView(refund({ state: "failed" }), "qc_passed").kind).toBe("looking");
    expect(refundView(refund({ state: "manual" }), "qc_passed").kind).toBe("looking");
  });
});

describe("panels", () => {
  const code = { code: "482913", attemptsLeft: 5, lockedUntil: null };
  it("shows the code with copy for pickup and drop-off, in en and hi", () => {
    const en = renderToStaticMarkup(
      <PickupCodePanel
        r={{ pickupCode: code, customerChoice: "pickup" }}
        t={tr("en")}
        locale="en"
      />,
    );
    expect(en).toContain("482913");
    expect(en).toContain("person collecting");
    const hi = renderToStaticMarkup(
      <PickupCodePanel
        r={{ pickupCode: code, customerChoice: "dropoff" }}
        t={tr("hi")}
        locale="hi"
      />,
    );
    expect(hi).toContain("दुकान पर सामान देते समय");
  });
  it("renders nothing without a code and says when entry is locked", () => {
    expect(
      renderToStaticMarkup(
        <PickupCodePanel
          r={{ pickupCode: null, customerChoice: "pickup" }}
          t={tr("en")}
          locale="en"
        />,
      ),
    ).toBe("");
    const locked = renderToStaticMarkup(
      <PickupCodePanel
        r={{
          pickupCode: { ...code, lockedUntil: "2999-01-01T00:00:00Z" },
          customerChoice: "pickup",
        }}
        t={tr("en")}
        locale="en"
      />,
    );
    expect(locked).toContain("locked until");
  });
  it("renders refund text per state and date only when present", () => {
    const html = (rf: RefundInfo, status: string, l: "en" | "hi" = "en") =>
      renderToStaticMarkup(<RefundPanel r={{ refund: rf, status }} t={tr(l)} locale={l} />);
    expect(html(refund({}), "return_requested")).toBe("");
    expect(html(refund({}), "qc_passed")).toContain("starts after the shop checks");
    const way = html(refund({ state: "pending", amountPaise: 49900 }), "qc_passed");
    expect(way).toContain("₹499");
    expect(way).not.toContain("Expected by");
    expect(
      html(
        refund({ state: "pending", amountPaise: 49900, dueAt: "2026-12-20T06:00:00Z" }),
        "qc_passed",
      ),
    ).toContain("Expected by");
    const done = html(
      refund({ state: "processed", amountPaise: 49900, processedAt: "2026-12-18T06:00:00Z" }),
      "refunded",
    );
    expect(done).toContain("Refunded");
    expect(done).toContain("₹499");
    expect(html(refund({ state: "failed" }), "qc_passed")).toContain("looking into your refund");
    expect(html(refund({ state: "manual" }), "qc_passed", "hi")).toContain("जाँच कर रहे हैं");
    expect(html(refund({ state: "processed", amountPaise: 49900 }), "refunded", "hi")).toContain(
      "रिफ़ंड हो गया",
    );
  });
});

describe("RiderPickupLine", () => {
  it("shows the stage, the rider and the link in English and Hindi; nothing when cancelled or absent", () => {
    const rider = {
      status: "assigned" as const,
      riderLabel: "Ravi",
      trackingUrl: "https://example.test/r/1",
    };
    const en = renderToStaticMarkup(<RiderPickupLine rider={rider} t={tr("en")} />);
    expect(en).toContain("A rider is on the way to you");
    expect(en).toContain("Rider: Ravi");
    expect(en).toContain('href="https://example.test/r/1"');
    expect(renderToStaticMarkup(<RiderPickupLine rider={rider} t={tr("hi")} />)).toContain("राइडर");
    expect(renderToStaticMarkup(<RiderPickupLine rider={null} t={tr("en")} />)).toBe("");
    expect(
      renderToStaticMarkup(
        <RiderPickupLine rider={{ ...rider, status: "cancelled" }} t={tr("en")} />,
      ),
    ).toBe("");
  });
});
