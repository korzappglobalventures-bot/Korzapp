// Entrypoint for the Supabase Edge runtime (Deno). All logic lives in handler.ts so it can be unit-tested under Node.
// Deployed with verify_jwt = true (the default): only signed-in callers reach it, and the database decides who owns which order.
// NOT DEPLOYED by this change (docs/RAZORPAY-PLAN.md S2): nothing calls it until the owner enters TEST keys (docs/runbooks/razorpay-test-mode-checklist.md).
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
