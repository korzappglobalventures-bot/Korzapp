// Entrypoint for the Supabase Edge runtime (Deno). Logic lives in handler.ts so it can be unit-tested under Node.
// Deployed with verify_jwt = false: Razorpay is not a signed-in user. The raw-body HMAC in handler.ts is the authorization.
// NOT DEPLOYED by this change (docs/RAZORPAY-PLAN.md S1): nothing calls it until the owner creates a Razorpay TEST webhook.
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
