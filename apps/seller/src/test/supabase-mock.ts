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
    signInWithPassword: vi.fn(),
    verifyOtp: vi.fn(),
  },
  /** `supabase.schema("api").rpc(name, args)`: the access gate's only server call. */
  rpc: vi.fn<(name: string, args?: unknown) => Promise<Reply>>(),
  schema: vi.fn(),
  /** `supabase.storage.from(bucket)`: upload and public URL (store logo). */
  storage: { from: vi.fn() },
  /** `supabase.functions.invoke(name, { body })`: the encrypt Edge Function. */
  functions: { invoke: vi.fn() },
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
  const { auth, rpc, schema, storage, functions } = supabaseMock;
  for (const fn of [...Object.values(auth), rpc, schema, storage.from, functions.invoke])
    fn.mockReset();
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
  auth.signInWithPassword.mockResolvedValue({ data: {}, error: null });
  schema.mockReturnValue({ rpc });
  storage.from.mockReturnValue({
    upload: vi.fn(async (path: string) => ({ data: { path }, error: null })),
    getPublicUrl: (path: string) => ({
      data: { publicUrl: `https://storage.test/store-logos/${path}` },
    }),
  });
}

/** What `api.current_seller_ids()` answers: a list of seller ids, or "error" for a failed call. */
export function setSellerScope(scope: string[] | "error"): void {
  supabaseMock.rpc.mockImplementation(async (name) =>
    name === "current_seller_ids" && scope !== "error"
      ? { data: scope, error: null }
      : { data: null, error: { message: "rpc failed" } },
  );
}
