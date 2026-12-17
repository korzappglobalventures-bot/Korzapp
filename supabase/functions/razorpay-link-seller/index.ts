// Entrypoint for the Supabase Edge runtime (Deno). All logic lives in handler.ts so it can be unit-tested under Node.
// Deploy with verify_jwt = true. Only the worker job link-approved-sellers calls it (service-role bearer PLUS the signed internal token).
// NOT DEPLOYED by this change (docs/RAZORPAY-PLAN.md S4): nothing calls it until the owner enters TEST keys and approves the config rows.
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
