import { describe, expect, it, vi } from "vitest";

vi.mock("../../core/logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
import { maskRecipient, safeFailureCode, type SendInput } from "./provider.js";
import { SandboxProvider } from "./sandbox-provider.js";

const input = (over: Partial<SendInput> = {}): SendInput => ({
  jobId: 7,
  channel: "sms",
  to: "+919999900001",
  recipientKind: "phone",
  text: "Your delivery code is secret 482913",
  templateKey: "order_packed",
  locale: "en",
  dltTemplateId: null,
  providerTemplateId: null,
  idempotencyKey: "job-7",
  ...over,
});

describe("SandboxProvider", () => {
  it("is not real and sends nothing, but logs only a masked recipient and the template", async () => {
    const info = vi.fn();
    const p = new SandboxProvider({ log: { info } });
    expect(p.real).toBe(false);
    const r = await p.send(input());
    expect(r).toMatchObject({ ok: true, costMicroInr: 0 });
    const logged = JSON.stringify(info.mock.calls);
    expect(logged).not.toContain("9999900001");
    expect(logged).not.toContain("482913");
    expect(logged).toContain("01"); // last two digits only
    expect(logged).toContain("order_packed");
  });
  it("returns the same message id for the same idempotency key", async () => {
    const p = new SandboxProvider({ log: { info: vi.fn() } });
    const a = await p.send(input());
    const b = await p.send(input());
    const c = await p.send(input({ idempotencyKey: "job-8", jobId: 8 }));
    expect(a).toEqual(b);
    expect(c).not.toEqual(a);
  });
  it("can be told to fail transiently or permanently, per channel", async () => {
    const p = new SandboxProvider({
      failMode: "transient",
      failChannels: ["whatsapp"],
      log: { info: vi.fn() },
    });
    expect(await p.send(input({ channel: "whatsapp" }))).toEqual({
      ok: false,
      retryable: true,
      code: "sandbox_transient",
    });
    expect((await p.send(input({ channel: "sms" }))).ok).toBe(true);
    p.failMode = "permanent";
    p.failChannels = [];
    expect(await p.send(input())).toEqual({
      ok: false,
      retryable: false,
      code: "sandbox_permanent",
    });
  });
});

describe("masking and failure codes", () => {
  it("masks a phone to its last two digits and an email to its first letters", () => {
    expect(maskRecipient("phone", "+919999900001")).toMatch(/^\*+01$/);
    expect(maskRecipient("phone", "5")).toBe("**");
    expect(maskRecipient("email", "asha@example.com")).toBe("a***@e***");
    expect(maskRecipient("email", "no-at-sign")).toBe("***");
  });
  it("accepts only database-safe failure codes", () => {
    expect(safeFailureCode("rate_limited")).toBe("rate_limited");
    expect(safeFailureCode("Bad Code!")).toBe("unknown");
    expect(safeFailureCode(undefined)).toBe("unknown");
  });
});
