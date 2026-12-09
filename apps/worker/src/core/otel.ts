// OpenTelemetry bootstrap per docs/PHASES.md M0 ("Observability: OpenTelemetry traces ...").
// With no OTEL_EXPORTER_OTLP_ENDPOINT set (local dev), this starts with no exporter configured --
// spans are created but go nowhere; it is not a no-op. Wiring a real collector is an infra
// decision blocked on the hosting platform gate (docs/ARCHITECTURE.md section 5), not a code task.
//
// KNOWN LIMITATION (ESM): this package is ESM. OpenTelemetry auto-instrumentation patches a module only
// if the SDK started BEFORE that module loaded, and for ESM it also needs the loader hook
// (`node --import` with import-in-the-middle). Starting the SDK from index.ts therefore does not
// reliably produce `pg`/`http` spans. Fix when the collector is chosen: move startup into a separate
// instrumentation file loaded with `--import`. Tracked in docs/PHASES.md M0 observability row.
import { NodeSDK } from "@opentelemetry/sdk-node";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { loadConfig } from "./config.js";
import { logger } from "./logger.js";

let sdk: NodeSDK | undefined;

export function startOtel(): void {
  const cfg = loadConfig();
  sdk = new NodeSDK({
    serviceName: "korza-worker",
    ...(cfg.OTEL_EXPORTER_OTLP_ENDPOINT ? { traceExporter: new OTLPTraceExporter() } : {}),
    instrumentations: [getNodeAutoInstrumentations()],
  });
  try {
    sdk.start();
    logger.info({ exporterConfigured: Boolean(cfg.OTEL_EXPORTER_OTLP_ENDPOINT) }, "otel started");
  } catch (err) {
    logger.error({ err }, "otel failed to start");
  }
}

export async function stopOtel(): Promise<void> {
  await sdk?.shutdown();
}
