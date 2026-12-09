// Entrypoint for the Supabase Edge runtime (Deno). All logic lives in handler.ts so it can be
// unit-tested under Node; this file only wires the platform in.
//
// Deployed with verify_jwt = false: Supabase Auth calls this hook, not a signed-in user, so there
// is no JWT. The Standard Webhooks signature check in handler.ts is the authorization.
//
// Secrets and settings are documented in config.ts; setup steps are in README.md.

import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
