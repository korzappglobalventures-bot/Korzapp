// The worker and the pa-webhook Edge Function use the SAME client file (docs/RAZORPAY-PLAN.md E "SDK vs fetch"). Two byte-identical copies
// because neither side can import from the other's tree; this test is the guard. Fix a failure with:
//   cp apps/worker/src/payments/adapters/razorpay-http.ts supabase/functions/_shared/razorpay-http.ts
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import * as worker from "./razorpay-http.js";

const here = dirname(fileURLToPath(import.meta.url));
const workerFile = resolve(here, "razorpay-http.ts");
const edgeFile = resolve(here, "../../../../../supabase/functions/_shared/razorpay-http.ts");
const norm = (s: string) => s.replace(/\r\n/g, "\n");

describe("razorpay-http parity (worker copy vs Edge Function copy)", () => {
  it("the two files are byte-identical (line endings aside)", () => {
    expect(norm(readFileSync(edgeFile, "utf8"))).toBe(norm(readFileSync(workerFile, "utf8")));
  });
  it("both copies give the same answers on the same vectors", async () => {
    const edge = (await import(/* @vite-ignore */ pathToFileURL(edgeFile).href)) as typeof worker;
    const body = '{"event":"payment.captured", "x":1}';
    expect(await edge.hmacSha256Hex("s", body)).toBe(await worker.hmacSha256Hex("s", body));
    const sig = await worker.hmacSha256Hex("s", body);
    expect(await edge.verifyRazorpaySignature(body, sig, ["old", "s"])).toBe(true);
    expect(await edge.verifyRazorpaySignature(body + " ", sig, ["s"])).toBe(false);
    expect(await edge.wireKey("rf", "rf_return_1")).toBe(await worker.wireKey("rf", "rf_return_1"));
    expect(edge.WEBHOOK_MAX_BODY_BYTES_DEFAULT).toBe(worker.WEBHOOK_MAX_BODY_BYTES_DEFAULT);
    expect(edge.keyMode("rzp_test_abcdef")).toBe(worker.keyMode("rzp_test_abcdef"));
  });
});
