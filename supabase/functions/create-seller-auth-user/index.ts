// Entrypoint for the Supabase Edge runtime (Deno). Logic lives in handler.ts so it can be unit-tested under Node.
// Deployed with verify_jwt = true; the database decides (api.has_permission) whether the caller may onboard sellers.
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
