// Entrypoint for the Supabase Edge runtime (Deno). All logic lives in handler.ts so it can be unit-tested under Node.
// Deployed with verify_jwt = true (the default): only signed-in callers reach it, and the database decides who may view which document.
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
