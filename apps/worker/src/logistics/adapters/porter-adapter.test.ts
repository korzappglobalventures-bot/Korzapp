import { describe, expect, it, vi } from "vitest";
import { PorterProvider, type PorterDeps } from "./porter-adapter.js";
import { PORTER_CONTRACT, type PorterContract } from "./porter-contract.js";
import { ProviderNotConfigured, ProviderTimeout, type BookInput } from "./provider.js";

// A FAKE contract with invented shapes, only to exercise the machinery. It says nothing about what Porter's real API looks like.
const FAKE: PorterContract = {
  baseUrl: "https://porter.invalid",
  auth: (s) => ({ authorization: `Bearer ${s}` }),
  quote: {
    method: "POST",
    path: "/q",
    body: (i) => ({ a: i.pickupPincode, b: i.dropPincode }),
    parse: (j) => ({ serviceable: (j as { ok: boolean }).ok, farePaise: 4000 }),
  },
  book: {
    path: "/b",
    body: (i) => ({ ref: i.idempotencyKey }),
    parse: (j) => {
      const x = j as { id?: string; fare?: number };
      if (!x.id || typeof x.fare !== "number") throw new Error("unreadable");
      return { externalId: x.id, farePaise: x.fare };
    },
  },
  track: { path: (id) => `/t/${id}`, parse: () => [] },
  cancel: { method: "POST", path: (id) => `/c/${id}` },
  lookup: { path: (k) => `/l/${k}`, parse: (j) => (j ? { externalId: "x", farePaise: 1 } : null) },
  webhook: {
    verify: (_b, h, secrets) => secrets.includes(h["x-sig"] ?? ""),
    parse: () => [],
  },
  cod: false,
  needsCoordinates: false,
};
const bookIn = { idempotencyKey: "book:s:1" } as unknown as BookInput;
const res = (status: number, body: unknown) =>
  ({ status, text: async () => JSON.stringify(body) }) as unknown as Response;
function make(over: Partial<PorterDeps> = {}) {
  const fetchMock = vi.fn();
  const p = new PorterProvider({
    contract: FAKE,
    getSecret: (n) => ({ KEY: "k-123", WH: "cur,prev" })[n],
    apiSecretName: "KEY",
    webhookSecretName: "WH",
    fetch: fetchMock as unknown as typeof fetch,
    ...over,
  });
  return { p, fetchMock };
}

describe("PorterProvider with the real (all unknown) contract", () => {
  it("throws provider_not_configured on every call and never touches the network", async () => {
    const fetchMock = vi.fn();
    const p = new PorterProvider({
      contract: PORTER_CONTRACT,
      getSecret: () => "x",
      apiSecretName: "KEY",
      webhookSecretName: "WH",
      fetch: fetchMock as unknown as typeof fetch,
    });
    const q = { pickupPincode: "1", dropPincode: "2", vehicle: "v", weightBand: "w" };
    await expect(p.quote(q)).rejects.toBeInstanceOf(ProviderNotConfigured);
    await expect(p.book(bookIn)).rejects.toBeInstanceOf(ProviderNotConfigured);
    await expect(
      p.track({ externalId: "e", bookedAt: new Date(), dropPincode: null }),
    ).rejects.toBeInstanceOf(ProviderNotConfigured);
    await expect(p.cancel("e")).rejects.toBeInstanceOf(ProviderNotConfigured);
    await expect(p.lookup("k")).rejects.toBeInstanceOf(ProviderNotConfigured);
    expect(() => p.parseWebhook("{}")).toThrow(ProviderNotConfigured);
    expect(p.verifyWebhook("{}", { "x-sig": "anything" })).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(p.capabilities).toEqual({
      lookupByReference: false,
      cod: false,
      minTrackIntervalSeconds: 60,
    });
  });
});

describe("PorterProvider machinery on a fake contract", () => {
  it("refuses before the network when the secret is not set", async () => {
    const { p, fetchMock } = make({ getSecret: () => undefined });
    await expect(p.book(bookIn)).rejects.toBeInstanceOf(ProviderNotConfigured);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it("sends the credential from the secret and the idempotency key", async () => {
    const { p, fetchMock } = make();
    fetchMock.mockResolvedValue(res(200, { id: "P1", fare: 4200 }));
    expect(await p.book(bookIn)).toEqual({ ok: true, externalId: "P1", farePaise: 4200 });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://porter.invalid/b");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k-123");
    expect(JSON.parse(init.body as string)).toEqual({ ref: "book:s:1" });
  });
  it("maps failures: 5xx and network to provider_error, 504 to timeout, unreadable 2xx to provider_error", async () => {
    const { p, fetchMock } = make();
    fetchMock.mockResolvedValueOnce(res(500, {}));
    expect(await p.book(bookIn)).toEqual({ ok: false, failureCode: "provider_error" });
    fetchMock.mockResolvedValueOnce(res(504, {}));
    expect(await p.book(bookIn)).toEqual({ ok: false, failureCode: "timeout" });
    fetchMock.mockRejectedValueOnce(new Error("socket"));
    expect(await p.book(bookIn)).toEqual({ ok: false, failureCode: "provider_error" });
    fetchMock.mockResolvedValueOnce(res(200, { nope: 1 }));
    expect(await p.book(bookIn)).toEqual({ ok: false, failureCode: "provider_error" });
  });
  it("turns an aborted call into ProviderTimeout", async () => {
    const { p, fetchMock } = make({ timeoutMs: 5 });
    fetchMock.mockImplementation(
      (_u: string, init: RequestInit) =>
        new Promise((_r, rej) => {
          init.signal!.addEventListener("abort", () =>
            rej(Object.assign(new Error("a"), { name: "AbortError" })),
          );
        }),
    );
    await expect(p.book(bookIn)).rejects.toBeInstanceOf(ProviderTimeout);
  });
  it("quote: non-2xx throws (the quote job skips the provider), 2xx parses", async () => {
    const { p, fetchMock } = make();
    const q = { pickupPincode: "1", dropPincode: "2", vehicle: "v", weightBand: "w" };
    fetchMock.mockResolvedValueOnce(res(503, {}));
    await expect(p.quote(q)).rejects.toThrow("porter_quote_http_503");
    fetchMock.mockResolvedValueOnce(res(200, { ok: true }));
    expect(await p.quote(q)).toEqual({ serviceable: true, farePaise: 4000 });
  });
  it("track asks at most once a minute per order", async () => {
    const { p, fetchMock } = make();
    fetchMock.mockResolvedValue(res(200, {}));
    const ctx = { externalId: "E1", bookedAt: new Date(0), dropPincode: null };
    await p.track(ctx, new Date(1_000_000));
    await p.track(ctx, new Date(1_030_000));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await p.track(ctx, new Date(1_061_000));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    await p.track({ ...ctx, externalId: "E2" }, new Date(1_061_000));
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
  it("lookup: 404 is null", async () => {
    const { p, fetchMock } = make();
    fetchMock.mockResolvedValueOnce(res(404, null));
    expect(await p.lookup("k")).toBeNull();
  });
  it("a webhook is verified against every secret in the list, and an empty or throwing verifier is false", () => {
    const { p } = make();
    expect(p.verifyWebhook("{}", { "x-sig": "prev" })).toBe(true);
    expect(p.verifyWebhook("{}", { "x-sig": "other" })).toBe(false);
    expect(make({ getSecret: () => undefined }).p.verifyWebhook("{}", { "x-sig": "" })).toBe(false);
    const boom = {
      ...FAKE,
      webhook: {
        ...FAKE.webhook!,
        verify: () => {
          throw new Error("x");
        },
      },
    };
    expect(make({ contract: boom }).p.verifyWebhook("{}", {})).toBe(false);
  });
});
