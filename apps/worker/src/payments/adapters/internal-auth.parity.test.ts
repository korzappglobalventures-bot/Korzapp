// The worker signs, the Edge Function verifies: the two files of internal-auth must be byte-identical (RAZORPAY-PLAN F2, slice S4). Fix a failure with:
//   cp supabase/functions/_shared/internal-auth.ts apps/worker/src/payments/adapters/internal-auth.ts
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import * as worker from "./internal-auth.js";

const here = dirname(fileURLToPath(import.meta.url));
const workerFile = resolve(here, "internal-auth.ts");
const edgeFile = resolve(here, "../../../../../supabase/functions/_shared/internal-auth.ts");
const norm = (s: string) => s.replace(/\r\n/g, "\n");
const SECRET = "s".repeat(40);

describe("internal-auth parity (worker copy vs Edge Function copy)", () => {
  it("the two files are byte-identical (line endings aside)", () => {
    expect(norm(readFileSync(edgeFile, "utf8"))).toBe(norm(readFileSync(workerFile, "utf8")));
  });
  it("a token signed by the worker verifies in the Edge Function copy, and only for its purpose and body", async () => {
    const edge = (await import(/* @vite-ignore */ pathToFileURL(edgeFile).href)) as typeof worker;
    const body = '{"seller_id":"x"}';
    const token = await worker.signInternalToken({
      secret: SECRET,
      purpose: "razorpay-link-seller",
      body,
    });
    expect(
      await edge.verifyInternalToken({
        secrets: [SECRET],
        purpose: "razorpay-link-seller",
        token,
        body,
      }),
    ).toEqual({ ok: true });
    expect(
      await edge.verifyInternalToken({ secrets: [SECRET], purpose: "other-function", token, body }),
    ).toMatchObject({ ok: false });
    expect(
      await edge.verifyInternalToken({
        secrets: [SECRET],
        purpose: "razorpay-link-seller",
        token,
        body: body + " ",
      }),
    ).toMatchObject({ ok: false });
  });
});
