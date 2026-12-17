// Worker configuration, loaded once from environment and validated. Never read process.env
// directly elsewhere in the worker (docs/RULES.md: shared validation, single source of truth).
import { existsSync } from "node:fs";
import { z } from "zod";

const EnvSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    // Direct connection or session-mode pooler — NEVER the transaction pooler (docs/ARCHITECTURE.md 3.2).
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    // TLS to Postgres. Configured here, NOT through ?sslmode= in the URL: pg treats sslmode=require as
    // verify-full, which fails against Supabase unless its CA is supplied (see apps/worker/README.md).
    //   verify-full  verify the server certificate (default; required in production)
    //   no-verify    encrypt but do not verify the certificate (local dev against a hosted DB only)
    //   disable      no TLS (local Docker Postgres)
    DATABASE_SSL: z.enum(["verify-full", "no-verify", "disable"]).default("verify-full"),
    // PEM file of the CA that signed the server certificate (Supabase: Project Settings > Database > SSL).
    DATABASE_SSL_CA_FILE: z.string().min(1).optional(),
    WORKER_POOL_MIN: z.coerce.number().int().min(1).default(2),
    WORKER_POOL_MAX: z.coerce.number().int().min(1).default(10), // 10-20 per docs/ARCHITECTURE.md 3.2
    HEALTH_PORT: z.coerce.number().int().min(1).default(8080),
    NOTIFY_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000), // notify consumer poll gap
    PAYMENTS_POLL_INTERVAL_MS: z.coerce.number().int().min(100).default(1000), // payments webhook consumer poll gap
    REFUND_EXECUTOR_INTERVAL_MS: z.coerce.number().int().min(1000).default(5000), // refund executor pass gap
    // Payments poller (S6, RAZORPAY-PLAN D4): gaps of the open-intent poll and of the reconciliation tick (which only acts when the database says a day is due),
    // and the pause between two Razorpay calls. Developer defaults, not business values.
    PAYMENTS_INTENT_POLL_INTERVAL_MS: z.coerce.number().int().min(10000).default(300000),
    // Route transfers (S5): observation of held transfers and the release pass; the database re-checks every gate, so a short cadence is safe
    PAYMENTS_TRANSFER_POLL_INTERVAL_MS: z.coerce.number().int().min(10000).default(300000),
    PAYMENTS_RECON_TICK_INTERVAL_MS: z.coerce.number().int().min(10000).default(60000),
    PAYMENTS_POLLER_PACE_MS: z.coerce.number().int().min(0).max(10000).default(250),
    // HMAC secret of the MOCK payment provider's webhooks. Dev default lives in payments/adapters/mock-provider.ts and is refused in
    // production (no mock provider runs in production without an explicit secret).
    // Data export runner (privacy): needs the project URL and the service-role key to write files into the private `data-exports`
    // bucket. Unset = the runner does not start (the worker logs it). Never logged.
    SUPABASE_URL: z.string().url().optional(),
    SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
    DATA_EXPORT_INTERVAL_MS: z.coerce.number().int().min(1000).default(15000),
    // Storage orphan sweep (same URL and key as the export runner). The loop only checks every STORAGE_SWEEP_INTERVAL_MS; a bucket really runs once
    // per storage.orphan_sweep.interval_hours (config row, default 24). STORAGE_SWEEP_ALLOW_DELETE is the deployment-level key for real deletion:
    // anything but the exact word "true" keeps this worker dry-run only, whatever the config row says.
    STORAGE_SWEEP_INTERVAL_MS: z.coerce.number().int().min(60000).default(3600000),
    STORAGE_SWEEP_ALLOW_DELETE: z
      .string()
      .optional()
      .transform((v) => v === "true"),
    MOCK_PA_WEBHOOK_SECRET: z.string().min(16).optional(),
    // Razorpay (docs/RAZORPAY-PLAN.md S1). Registered only when all three are set. TEST keys outside production; a rzp_live_ key is accepted only in production (S8).
    // the database payment-model guard (0184) still applies to live orders; a rzp_test_ key is refused in production. RAZORPAY_WEBHOOK_SECRETS is
    // "current,previous" (rotation overlap). Never logged, never in the repo; the owner enters them.
    RAZORPAY_KEY_ID: z.string().min(1).optional(),
    RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
    RAZORPAY_WEBHOOK_SECRETS: z.string().min(1).optional(),
    // Linked-account onboarding job (RAZORPAY-PLAN S4, DBSCHEMA C-197). The job signs a 60-second internal token for the Edge Function razorpay-link-seller
    // with INTERNAL_FUNCTION_HMAC_SECRET (same name and value as the function's secret; at least 32 characters). Unset = the job does not start. Whether any
    // seller is linked at all is decided in the database (approved config row payments.linked_account.enabled); this only tunes the loop.
    INTERNAL_FUNCTION_HMAC_SECRET: z.string().min(32).optional(),
    LINKED_ACCOUNT_INTERVAL_MS: z.coerce.number().int().min(5000).default(30000),
    // Notification dispatcher (docs/DBSCHEMA.md 22.1, C-150). Whether anything is sent at all is decided in the database (approved config rows and a
    // kill switch, default off); these only tune the loop. The sandbox provider sends nothing: it is registered outside production unless
    // NOTIFY_SANDBOX=true, and NOTIFY_SANDBOX_FAIL (a test aid) is refused in production.
    NOTIFY_DISPATCH_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
    NOTIFY_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    NOTIFY_SEND_TIMEOUT_MS: z.coerce.number().int().min(1000).max(60000).default(15000),
    // HMAC key for recipient_hash in the send log (never the raw contact). Unset outside production = a fixed dev value; unset in production = no hash is stored (the worker still runs).
    NOTIFY_HASH_PEPPER: z.string().min(16).optional(),
    NOTIFY_SANDBOX: z
      .string()
      .optional()
      .transform((v) => v === "true"),
    NOTIFY_SANDBOX_FAIL: z.enum(["none", "transient", "permanent"]).default("none"),
    // Hyperlocal delivery (docs/HYPERLOCAL-PLAN.md H2). Whether anything is booked is decided in the database (approved config row hyperlocal.enabled, a kill switch,
    // a provider account); these only tune the loops. The MOCK partner runs outside production only (a secret set in production stops the worker at start).
    // MOCK_HYPERLOCAL_WEBHOOK_URL: when set, the simulator POSTs its signed events to that hyperlocal-webhook URL instead of applying them in-process.
    HYPERLOCAL_INTERVAL_MS: z.coerce.number().int().min(1000).default(5000),
    HYPERLOCAL_PURGE_INTERVAL_MS: z.coerce.number().int().min(60000).default(21600000),
    HYPERLOCAL_CONSUMER_INTERVAL_MS: z.coerce.number().int().min(100).default(1000),
    MOCK_HYPERLOCAL_WEBHOOK_SECRET: z.string().min(16).optional(),
    MOCK_HYPERLOCAL_STEP_SECONDS: z.coerce.number().int().min(1).max(600).default(20),
    MOCK_HYPERLOCAL_WEBHOOK_URL: z.string().url().optional(),
    LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
    OTEL_EXPORTER_OTLP_ENDPOINT: z.string().optional(), // unset = no exporter is configured
  })
  .superRefine((cfg, ctx) => {
    if (cfg.NODE_ENV === "production" && cfg.NOTIFY_SANDBOX_FAIL !== "none") {
      ctx.addIssue({
        code: "custom",
        path: ["NOTIFY_SANDBOX_FAIL"],
        message: "must be none in production",
      });
    }
    if (cfg.NODE_ENV === "production" && cfg.DATABASE_SSL !== "verify-full") {
      ctx.addIssue({
        code: "custom",
        path: ["DATABASE_SSL"],
        message:
          "must be verify-full in production (certificate verification cannot be turned off)",
      });
    }
  });

export type WorkerConfig = z.infer<typeof EnvSchema>;

/** Pure: validates an environment object. Throws `invalid_worker_config: ...` with every problem listed. */
export function parseConfig(env: Record<string, string | undefined>): WorkerConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(
      `invalid_worker_config: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    );
  }
  return parsed.data;
}

/**
 * Local-development convenience: load ./.env if present. Never in production, and process.loadEnvFile
 * does not override variables that are already set, so a real environment always wins.
 */
function loadDevEnvFile(): void {
  if (process.env["NODE_ENV"] === "production") return;
  if (existsSync(".env")) process.loadEnvFile(".env");
}

let cached: WorkerConfig | undefined;

/** Loads .env (dev only), validates process.env once and caches the result. */
export function loadConfig(): WorkerConfig {
  if (cached) return cached;
  loadDevEnvFile();
  cached = parseConfig(process.env);
  return cached;
}
