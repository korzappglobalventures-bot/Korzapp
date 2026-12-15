import type { Page, Route } from "@playwright/test";

// MOCKED BACKEND FOR ACCESSIBILITY SPECS. This file NEVER talks to a real database.
//
// The seller and admin apps are served with a fake Supabase address (http://127.0.0.1:54321) and fake key
// (see playwright.config.ts). Every request the app makes to that address is answered here by Playwright route
// interception with fixed, fake, low-entropy JSON, and a fake signed-in session is written to localStorage.
// Nothing leaves the browser. The goal is to draw each screen in each state for axe and keyboard checks; it is
// NOT a test of business logic, and the fixtures are shaped to what the app's own zod parsers accept, not to
// what the real RPCs return today (the live seller smoke, a11y-seller-live.spec.ts, guards that drift).
//
// An RPC that has no fixture gets a 404 and is recorded in `mock.unmocked`; the specs fail on it, so a missing
// fixture is a visible gap, never a silent empty screen.

export type MockReply = unknown | { __status: number; body: unknown };
export type MockFixture = MockReply | ((args: Record<string, unknown>) => MockReply);

/** An HTTP error answer (PostgREST shape) for an RPC fixture. */
export const failWith = (status: number, message: string): MockReply => ({
  __status: status,
  body: { code: "P0001", message, details: null, hint: null },
});

/** A slow answer, so the loading state stays on screen long enough to be checked. Resolve it with `release()`. */
export function never(): { fixture: MockFixture; release: () => void } {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  return {
    fixture: () => gate.then(() => ({ __status: 503, body: { message: "released" } })),
    release,
  };
}

export interface MockBackend {
  /** RPC names the app called that had no fixture. Must be empty at the end of a test. */
  unmocked: string[];
  /** Every RPC call, in order, with its arguments. */
  calls: { name: string; args: Record<string, unknown> }[];
  /** Replace or add one fixture while the page is open. */
  set(name: string, fixture: MockFixture): void;
}

const FAKE_USER_ID = "00000000-0000-4000-8000-000000000001";
const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");

/** supabase-js stores the session under sb-<first label of the host>-auth-token: sb-127-auth-token for the fake URL. */
export const SESSION_KEY = "sb-127-auth-token";

export function fakeSession(opts: { aal?: "aal1" | "aal2"; phone?: string } = {}) {
  const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 24;
  const aal = opts.aal ?? "aal2";
  const jwt = `${b64({ alg: "HS256", typ: "JWT" })}.${b64({
    sub: FAKE_USER_ID,
    aud: "authenticated",
    role: "authenticated",
    aal,
    amr: [{ method: "totp", timestamp: exp - 100 }],
    session_id: "00000000-0000-4000-8000-0000000000aa",
    exp,
  })}.ZmFrZS1zaWduYXR1cmU`;
  return {
    access_token: jwt,
    refresh_token: "fake-refresh-token",
    token_type: "bearer",
    expires_in: 86400,
    expires_at: exp,
    user: {
      id: FAKE_USER_ID,
      aud: "authenticated",
      role: "authenticated",
      phone: opts.phone ?? "919999900001",
      app_metadata: {},
      user_metadata: {},
      created_at: "2026-01-01T00:00:00Z",
      factors: [
        {
          id: "00000000-0000-4000-8000-0000000000f1",
          factor_type: "totp",
          status: "verified",
          friendly_name: "Test",
          created_at: "2026-01-01T00:00:00Z",
          updated_at: "2026-01-01T00:00:00Z",
        },
      ],
    },
  };
}

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "content-type": "application/json",
};

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, headers: CORS, body: JSON.stringify(body) });

export interface MockOptions {
  fixtures: Record<string, MockFixture>;
  /** Stay signed out (no session in storage). */
  signedOut?: boolean;
  aal?: "aal1" | "aal2";
  /** Seller app language, stored the way the language toggle stores it. */
  lang?: "en" | "hi";
}

/**
 * Call BEFORE page.goto. Intercepts everything for the fake Supabase address and puts a fake session in
 * localStorage. Requests to anything else are not touched (the app's own files load normally).
 */
export async function installMockBackend(page: Page, opts: MockOptions): Promise<MockBackend> {
  const fixtures = new Map(Object.entries(opts.fixtures));
  const mock: MockBackend = {
    unmocked: [],
    calls: [],
    set: (name, fixture) => void fixtures.set(name, fixture),
  };

  if (!opts.signedOut) {
    const session = fakeSession({ aal: opts.aal });
    await page.addInitScript(
      ([key, value]) => window.localStorage.setItem(key as string, value as string),
      [SESSION_KEY, JSON.stringify(session)],
    );
  }
  if (opts.lang) {
    await page.addInitScript(
      (lang) => window.localStorage.setItem("korza.locale", lang),
      opts.lang,
    );
  }

  await page.route(/^http:\/\/127\.0\.0\.1:54321\//, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });

    const rpc = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z_0-9]+)$/);
    if (rpc) {
      const name = rpc[1] as string;
      let args: Record<string, unknown> = {};
      try {
        args = (req.postDataJSON() as Record<string, unknown>) ?? {};
      } catch {
        /* GET or empty body */
      }
      mock.calls.push({ name, args });
      const fixture = fixtures.get(name);
      if (fixture === undefined) {
        mock.unmocked.push(name);
        return json(route, 404, { code: "PGRST202", message: `unmocked rpc ${name}` });
      }
      const reply = typeof fixture === "function" ? await fixture(args) : fixture;
      if (reply && typeof reply === "object" && "__status" in reply) {
        const r = reply as { __status: number; body: unknown };
        return json(route, r.__status, r.body);
      }
      return json(route, 200, reply ?? null);
    }
    if (url.pathname.startsWith("/auth/v1/")) {
      if (url.pathname.endsWith("/user")) return json(route, 200, fakeSession().user);
      if (url.pathname.endsWith("/logout")) return route.fulfill({ status: 204, headers: CORS });
      return json(route, 200, fakeSession({ aal: opts.aal }));
    }
    if (url.pathname.startsWith("/functions/v1/")) {
      const name = url.pathname.split("/").pop() as string;
      const fixture = fixtures.get(`fn:${name}`);
      if (fixture === undefined) {
        mock.unmocked.push(`fn:${name}`);
        return json(route, 404, { message: `unmocked function ${name}` });
      }
      return json(route, 200, typeof fixture === "function" ? await fixture({}) : fixture);
    }
    // Direct table reads and Storage: an empty list / empty object keeps the screen drawing.
    if (url.pathname.startsWith("/storage/v1/")) return json(route, 200, {});
    return json(route, 200, []);
  });
  return mock;
}
