// A stand-in for the Supabase browser client. The real one is created at import time from env
// values and talks to the network, so every test mocks `lib/supabase` with this object:
//   vi.mock("../lib/supabase", async () => ({ supabase: (await import("../test/supabase-mock")).supabaseMock }));
import type { Session } from "@supabase/supabase-js";
import { vi } from "vitest";

type Reply = { data: unknown; error: unknown };
type AuthListener = (event: string, session: Session | null) => void;

export const supabaseMock = {
  auth: {
    getSession: vi.fn(),
    onAuthStateChange: vi.fn<(listener: AuthListener) => unknown>(),
    signOut: vi.fn(),
    signInWithOtp: vi.fn(),
    verifyOtp: vi.fn(),
    mfa: {
      enroll: vi.fn(),
      challenge: vi.fn(),
      verify: vi.fn(),
      listFactors: vi.fn(),
      unenroll: vi.fn(),
      getAuthenticatorAssuranceLevel: vi.fn(),
    },
  },
  /** `supabase.schema("api").rpc(name, args)`: the access gate's only server call. */
  rpc: vi.fn<(name: string, args?: unknown) => Promise<Reply>>(),
  schema: vi.fn(),
  /** `supabase.functions.invoke(name, { body })`: the signed-URL Edge Function. */
  functions: { invoke: vi.fn() },
  /** `supabase.storage.from(bucket)`: the payout proof upload and its signed link. */
  storage: { from: vi.fn() },
};

let current: Session | null = null;

export function fakeSession(phone = "+919876543210"): Session {
  return { access_token: "token", user: { id: "user-1", phone } } as unknown as Session;
}

/** Sets who is signed in; null means signed out. */
export function setSession(session: Session | null): void {
  current = session;
}

/** Call in beforeEach: clears every call, and restores the default signed-out behaviour. */
export function resetSupabaseMock(): void {
  current = null;
  const { auth, rpc, schema } = supabaseMock;
  const { mfa, ...authFns } = auth;
  for (const fn of [
    ...Object.values(authFns),
    ...Object.values(mfa),
    rpc,
    schema,
    supabaseMock.functions.invoke,
    supabaseMock.storage.from,
  ])
    fn.mockReset();
  setAal("aal2");
  mfa.listFactors.mockResolvedValue({ data: { all: [], totp: [] }, error: null });
  mfa.unenroll.mockResolvedValue({ data: {}, error: null });
  mfa.challenge.mockResolvedValue({ data: { id: "challenge-1" }, error: null });
  mfa.verify.mockResolvedValue({ data: {}, error: null });
  mfa.enroll.mockResolvedValue({
    data: {
      id: "factor-new",
      totp: { qr_code: "data:image/svg+xml;utf8,<svg/>", secret: "ABCDEFGHIJKLMNOP" },
    },
    error: null,
  });
  auth.getSession.mockImplementation(async () => ({ data: { session: current }, error: null }));
  auth.onAuthStateChange.mockImplementation((listener) => {
    listener("INITIAL_SESSION", current);
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  auth.signOut.mockImplementation(async () => {
    current = null;
    return { error: null };
  });
  auth.signInWithOtp.mockResolvedValue({ data: {}, error: null });
  auth.verifyOtp.mockResolvedValue({ data: {}, error: null });
  schema.mockReturnValue({ rpc });
}

/**
 * What `api.holds_permission(p_key)` answers (the role gate; has_permission needs AAL2): the permission keys the user holds, or "error" for a
 * failed call.
 */
export function setPermissions(held: string[] | "error"): void {
  supabaseMock.rpc.mockImplementation(async (name, args) =>
    name === "holds_permission" && held !== "error"
      ? { data: held.includes((args as { p_key: string }).p_key), error: null }
      : { data: null, error: { message: "rpc failed" } },
  );
}

/** The session's assurance level: "aal2" (done), "verify" (a factor exists), "enroll" (none), "error". */
export function setAal(level: "aal2" | "verify" | "enroll" | "error"): void {
  supabaseMock.auth.mfa.getAuthenticatorAssuranceLevel.mockImplementation(async () => {
    if (level === "error") return { data: null, error: { message: "aal failed" } };
    return {
      data: {
        currentLevel: level === "aal2" ? "aal2" : "aal1",
        nextLevel: level === "enroll" ? "aal1" : "aal2",
      },
      error: null,
    };
  });
}
