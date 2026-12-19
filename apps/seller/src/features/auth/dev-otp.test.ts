import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetSupabaseMock, supabaseMock } from "../../test/supabase-mock";
import { sendOtp, verifyOtp } from "./actions";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));
const flag = vi.hoisted(() => ({ on: true }));
vi.mock("../../lib/env", () => ({
  env: {
    supabaseUrl: "https://x.supabase.co",
    supabasePublishableKey: "pk",
    get devOtp() {
      return flag.on;
    },
  },
}));

const { auth } = supabaseMock;
const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("dev test sign-in", () => {
  beforeEach(() => {
    resetSupabaseMock();
    flag.on = true;
    vi.unstubAllGlobals();
  });

  it("skips the SMS and signs in with the returned password when the function says dev", async () => {
    const f = vi.fn((_u: string, init?: RequestInit) => {
      const b = JSON.parse(String(init?.body));
      return b.action === "start" ? reply(200, { mode: "dev" }) : reply(200, { password: "pw" });
    });
    vi.stubGlobal("fetch", f);
    expect(await sendOtp({ phone: "9876543210" })).toEqual({ ok: true });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    expect(await verifyOtp({ phone: "9876543210", code: "123456" })).toEqual({ ok: true });
    expect(auth.signInWithPassword).toHaveBeenCalledWith({
      phone: "+919876543210",
      password: "pw",
    });
    expect(auth.verifyOtp).not.toHaveBeenCalled();
  });

  it("maps a wrong code to invalid_code", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn((_u: string, init?: RequestInit) =>
        JSON.parse(String(init?.body)).action === "start"
          ? reply(200, { mode: "dev" })
          : reply(401, { error: "invalid_code" }),
      ),
    );
    await sendOtp({ phone: "9876543210" });
    expect(await verifyOtp({ phone: "9876543210", code: "000000" })).toEqual({
      ok: false,
      error: "invalid_code",
    });
    expect(auth.signInWithPassword).not.toHaveBeenCalled();
  });

  it("uses the normal SMS flow when the function says normal, or is unreachable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => reply(200, { mode: "normal" })),
    );
    expect(await sendOtp({ phone: "9876543210" })).toEqual({ ok: true });
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(await verifyOtp({ phone: "9876543210", code: "123456" })).toEqual({ ok: true });
    expect(auth.verifyOtp).toHaveBeenCalledTimes(1);

    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );
    await sendOtp({ phone: "9876543210" });
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(2);
  });

  it("never calls the function when the build flag is off", async () => {
    flag.on = false;
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    await sendOtp({ phone: "9876543210" });
    expect(f).not.toHaveBeenCalled();
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(1);
  });
});
