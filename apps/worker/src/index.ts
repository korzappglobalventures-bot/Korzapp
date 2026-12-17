// Worker entrypoint. docs/PHASES.md M0 scope only: health endpoint + outbox relay skeleton.
// Queue consumers, sagas, timers and settlement/recon singletons (docs/ARCHITECTURE.md 3.2) land
// module by module as their schemas arrive (see apps/worker/src/<module>/{consumers,jobs,adapters}).
import { startOtel, stopOtel } from "./core/otel.js";
import { startHealthServer } from "./core/health.js";
import { startOutboxRelay } from "./platform/jobs/outbox-relay.js";
import { startNotifyPlanner } from "./notify/consumers/planner.js";
import { startNotifyDispatcher } from "./notify/jobs/dispatcher.js";
import { buildProviderRegistry, startPaymentsConsumer } from "./payments/consumers/webhooks.js";
import { buildHandlers, startPoller } from "./payments/poller/index.js";
import { startRefundExecutor } from "./payments/jobs/execute-refunds.js";
import { startLinkJob } from "./payments/jobs/link-approved-sellers.js";
import { RazorpayLinkedAccounts } from "./payments/adapters/razorpay-linked.js";
import { startDataExportRunner } from "./compliance/jobs/data-export.js";
import { startStorageOrphanSweep } from "./platform/jobs/storage-orphan-sweep.js";
import { buildHyperlocalRegistry } from "./logistics/registry.js";
import { startDeliveryConsumer } from "./logistics/consumers/webhooks.js";
import { startBookingJob } from "./logistics/jobs/book-shipments.js";
import { startPollJob } from "./logistics/jobs/poll-bookings.js";
import { startReturnPickupJob } from "./logistics/jobs/return-pickups.js";
import { startPurgeJob } from "./logistics/jobs/purge-raw-events.js";
import { startQuoteJob } from "./logistics/jobs/quote-requests.js";
import { loadConfig } from "./core/config.js";
import { closePool } from "./core/db.js";
import { logger } from "./core/logger.js";

// NOTE: static imports are hoisted, so this runs after every import above has loaded. That is fine
// while no collector exists; see the ESM note in core/otel.ts before relying on auto-instrumentation.
startOtel();

const server = startHealthServer();
const stopRelay = startOutboxRelay();
const stopNotify = startNotifyPlanner(loadConfig().NOTIFY_POLL_INTERVAL_MS);
const stopDispatch = startNotifyDispatcher(loadConfig().NOTIFY_DISPATCH_INTERVAL_MS);
const paymentProviders = buildProviderRegistry();
const stopPayments =
  paymentProviders.size > 0
    ? startPaymentsConsumer(paymentProviders, loadConfig().PAYMENTS_POLL_INTERVAL_MS)
    : () => {
        logger.warn(
          "payments consumer not started: no payment provider is enabled (set MOCK_PA_WEBHOOK_SECRET)",
        );
      };

const stopRefunds =
  paymentProviders.size > 0
    ? startRefundExecutor(paymentProviders, loadConfig().REFUND_EXECUTOR_INTERVAL_MS)
    : () => undefined;

const cfg = loadConfig();

// One payments poller (S6): open-intent poll and reconciliation, each behind a database lease. Idle unless a real provider is registered.
const stopPoller = startPoller(
  buildHandlers({
    providers: paymentProviders,
    intentIntervalSeconds: cfg.PAYMENTS_INTENT_POLL_INTERVAL_MS / 1000,
    reconIntervalSeconds: cfg.PAYMENTS_RECON_TICK_INTERVAL_MS / 1000,
    transferIntervalSeconds: cfg.PAYMENTS_TRANSFER_POLL_INTERVAL_MS / 1000,
    paceMs: cfg.PAYMENTS_POLLER_PACE_MS,
    // linked-account status poll (S4): needs the Razorpay provider (its key guard has run); the database lists nothing until the feature is approved
    ...(paymentProviders.has("razorpay") && cfg.RAZORPAY_KEY_ID && cfg.RAZORPAY_KEY_SECRET
      ? {
          linkedAccounts: {
            linked: new RazorpayLinkedAccounts({
              keyId: cfg.RAZORPAY_KEY_ID,
              keySecret: cfg.RAZORPAY_KEY_SECRET,
            }),
            intervalSeconds: 300,
            paceMs: cfg.PAYMENTS_POLLER_PACE_MS,
          },
        }
      : {}),
  }),
  `worker-${process.pid}`,
);

// Linked-account onboarding (S4): claims approved sellers and calls the Edge Function razorpay-link-seller. Idle until the approved config rows exist.
const stopLinking =
  cfg.SUPABASE_URL && cfg.SUPABASE_SERVICE_ROLE_KEY && cfg.INTERNAL_FUNCTION_HMAC_SECRET
    ? startLinkJob(
        {
          supabaseUrl: cfg.SUPABASE_URL,
          serviceKey: cfg.SUPABASE_SERVICE_ROLE_KEY,
          internalSecret: cfg.INTERNAL_FUNCTION_HMAC_SECRET,
        },
        cfg.LINKED_ACCOUNT_INTERVAL_MS,
      )
    : () => {
        logger.warn(
          "link-approved-sellers not started: set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and INTERNAL_FUNCTION_HMAC_SECRET",
        );
      };

// Hyperlocal delivery: webhook consumer, booking job, polling / mock simulator. Each does nothing until the database says HYPERLOCAL is on (approved config row,
// kill switch off, a provider account), so starting them is safe.
const hyperlocalProviders = buildHyperlocalRegistry(cfg);
const stopDelivery = startDeliveryConsumer(
  hyperlocalProviders,
  cfg.HYPERLOCAL_CONSUMER_INTERVAL_MS,
);
const stopBooking = startBookingJob(hyperlocalProviders, cfg.HYPERLOCAL_INTERVAL_MS);
const stopQuotes = startQuoteJob(hyperlocalProviders, cfg.HYPERLOCAL_INTERVAL_MS);
const stopPurge = startPurgeJob(cfg.HYPERLOCAL_PURGE_INTERVAL_MS);
const stopReturnPickups = startReturnPickupJob(hyperlocalProviders, cfg.HYPERLOCAL_INTERVAL_MS);
const stopPoll = startPollJob(
  hyperlocalProviders,
  cfg.HYPERLOCAL_INTERVAL_MS,
  cfg.MOCK_HYPERLOCAL_WEBHOOK_URL,
);
const stopExports =
  cfg.SUPABASE_URL && cfg.SUPABASE_SERVICE_ROLE_KEY
    ? startDataExportRunner(
        { supabaseUrl: cfg.SUPABASE_URL, serviceKey: cfg.SUPABASE_SERVICE_ROLE_KEY },
        cfg.DATA_EXPORT_INTERVAL_MS,
      )
    : () => {
        logger.warn(
          "data export runner not started: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
        );
      };

const stopSweep =
  cfg.SUPABASE_URL && cfg.SUPABASE_SERVICE_ROLE_KEY
    ? startStorageOrphanSweep(
        {
          supabaseUrl: cfg.SUPABASE_URL,
          serviceKey: cfg.SUPABASE_SERVICE_ROLE_KEY,
          allowDelete: cfg.STORAGE_SWEEP_ALLOW_DELETE,
        },
        cfg.STORAGE_SWEEP_INTERVAL_MS,
      )
    : () => {
        logger.warn(
          "storage orphan sweep not started: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY",
        );
      };

async function shutdown(signal: string) {
  logger.info({ signal }, "worker shutting down");
  stopRelay();
  stopNotify();
  stopDispatch();
  stopPayments();
  stopRefunds();
  stopPoller();
  stopLinking();
  stopExports();
  stopSweep();
  stopDelivery();
  stopBooking();
  stopQuotes();
  stopPurge();
  stopReturnPickups();
  stopPoll();
  server.close();
  await closePool();
  await stopOtel();
  process.exit(0);
}

process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

logger.info("korza-worker started");
