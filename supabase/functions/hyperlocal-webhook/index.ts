// Entrypoint for the Supabase Edge runtime (Deno). Logic lives in handler.ts so it can be unit-tested under Node.
// Deployed with verify_jwt = false: a delivery partner is not a signed-in user. The raw-body HMAC in handler.ts is the authorization.
// NOT DEPLOYED by this change (docs/HYPERLOCAL-PLAN.md): nothing calls it until the owner sets the secret and a mock or real partner is configured.
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
