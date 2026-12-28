// Entrypoint for the Supabase Edge runtime (Deno). Logic lives in handler.ts so it can be unit-tested under Node.
// Deployed with verify_jwt = true; the database decides (api.get_return_refund_destination) which return the caller may save a destination for.
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
