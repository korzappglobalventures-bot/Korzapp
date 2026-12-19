// Entrypoint for the Supabase Edge runtime (Deno). All logic lives in handler.ts so it can be unit-tested under Node.
// DEV ONLY. Deployed with verify_jwt = false (the caller has no session yet); the guards in handler.ts are the protection.
import { createHandler } from "./handler.ts";

declare const Deno: {
  env: { toObject(): Record<string, string> };
  serve(handler: (req: Request) => Response | Promise<Response>): unknown;
};

Deno.serve(createHandler({ getEnv: () => Deno.env.toObject() }));
