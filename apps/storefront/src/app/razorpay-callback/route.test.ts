import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./[orderId]/route";

const ID = "11111111-1111-4111-8111-111111111111";
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const call = (id: string, body: FormData, q = "") =>
  POST(
    new NextRequest(`https://shop.example/razorpay-callback/${id}${q}`, { method: "POST", body }),
    {
      params: Promise.resolve({ orderId: id }),
    },
  );

describe("razorpay-callback (redirect mode)", () => {
  it("303s to the pay page with the three fields and never confirms anything itself", async () => {
    const res = await call(
      ID,
      form({
        razorpay_order_id: "order_ABC123def456",
        razorpay_payment_id: "pay_XYZ789ghi012",
        razorpay_signature: "b".repeat(64),
      }),
    );
    expect(res.status).toBe(303);
    const loc = new URL(res.headers.get("location")!);
    expect(loc.pathname).toBe(`/pay/${ID}`);
    expect(loc.searchParams.get("razorpay_payment_id")).toBe("pay_XYZ789ghi012");
  });
  it("keeps the Hindi path", async () => {
    const res = await call(ID, form({}), "?l=hi");
    expect(new URL(res.headers.get("location")!).pathname).toBe(`/hi/pay/${ID}`);
  });
  it("sends a failure post or a malformed one to the pay page as failed, with no echoed values", async () => {
    const res = await call(
      ID,
      form({ razorpay_payment_id: "pay_<x>", "error[code]": "BAD_REQUEST_ERROR" }),
    );
    const loc = new URL(res.headers.get("location")!);
    expect(loc.searchParams.get("rp")).toBe("failed");
    expect(loc.searchParams.get("razorpay_payment_id")).toBeNull();
  });
  it("404s a bad order id", async () => {
    expect((await call("nope", form({}))).status).toBe(404);
  });
});
