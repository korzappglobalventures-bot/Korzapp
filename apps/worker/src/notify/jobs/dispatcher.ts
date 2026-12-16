// Notification dispatcher: claims jobs from notify.job, renders the template, hands the message to the provider adapter and reports the result.
// All decisions that must survive a crash (retry timing, dead letter, fallback channel, rate limit, "is sending on at all") live in the database
// (migration 0150); this file only moves one job through render -> send -> report. It never logs a contact, a body or a delivery code.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import { loadConfig } from "../../core/config.js";
import { recipientHash } from "../hash.js";
import { renderTemplate, RenderError } from "../render.js";
import {
  safeFailureCode,
  type Channel,
  type ProviderAdapter,
  type SendResult,
} from "../adapters/provider.js";
import { SandboxProvider } from "../adapters/sandbox-provider.js";

interface Db {
  query(sql: string, params?: unknown[]): Promise<{ rows: any[] }>; // eslint-disable-line @typescript-eslint/no-explicit-any
}
interface Log {
  info(o: object, m: string): void;
  warn(o: object, m: string): void;
  error(o: object, m: string): void;
}

export interface ClaimedJob {
  id: string;
  template_key: string;
  channel: Channel;
  locale: "en" | "hi";
  recipient_kind: string;
  vars: Record<string, unknown>;
  attempt: number;
  max_attempts: number;
  provider: string;
}

export interface DispatcherDeps {
  db: Db;
  providers: Map<string, ProviderAdapter>;
  pepper?: string | undefined;
  /** false = no pepper in production: no hash is stored (a fixed dev key must never protect real recipients). */
  hashEnabled?: boolean;
  batchSize?: number;
  sendTimeoutMs?: number;
  concurrency?: number;
  log?: Log;
}

const FINISH_SQL = `select notify.job_finish($1::bigint, $2::int, $3, $4::boolean, $5, $6, $7, $8::int, $9::bytea, $10::bigint, $11::boolean) as r`;

/** The registry of adapters by the name the database returns in `provider`. Only the sandbox exists; it is not registered in production. */
export function buildNotifyProviders(cfg = loadConfig()): Map<string, ProviderAdapter> {
  const m = new Map<string, ProviderAdapter>();
  if (cfg.NODE_ENV !== "production" || cfg.NOTIFY_SANDBOX) {
    m.set("sandbox", new SandboxProvider({ failMode: cfg.NOTIFY_SANDBOX_FAIL }));
  }
  return m;
}

/** An adapter that throws or hangs is a transient failure, never a crash of the loop. */
export async function sendWithTimeout(
  adapter: ProviderAdapter,
  input: Parameters<ProviderAdapter["send"]>[0],
  timeoutMs: number,
): Promise<SendResult> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<SendResult>((resolve) => {
    timer = setTimeout(
      () => resolve({ ok: false, retryable: true, code: "send_timeout" }),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([adapter.send(input), timeout]);
  } catch {
    return { ok: false, retryable: true, code: "send_exception" };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function finish(
  db: Db,
  job: ClaimedJob,
  outcome: "sent" | "failed" | "no_contact" | "template_missing",
  extra: {
    retryable?: boolean;
    provider?: string | null;
    messageId?: string | null;
    code?: string | null;
    templateVersion?: number | null;
    hash?: Buffer | null;
    cost?: number | null;
    real?: boolean;
  } = {},
): Promise<string> {
  const { rows } = await db.query(FINISH_SQL, [
    job.id,
    job.attempt,
    outcome,
    extra.retryable ?? false,
    extra.provider ?? null,
    extra.messageId ?? null,
    extra.code ?? null,
    extra.templateVersion ?? null,
    extra.hash ?? null,
    extra.cost ?? null,
    extra.real ?? false,
  ]);
  return String(rows[0]?.r ?? "ignored");
}

/** One job, start to finish. Never throws for a job-level reason; a database failure while reporting is left to the lease to recover. */
export async function processJob(job: ClaimedJob, deps: DispatcherDeps): Promise<string> {
  const log = deps.log ?? logger;
  const { db } = deps;
  const adapter = deps.providers.get(job.provider);
  if (!adapter)
    return finish(db, job, "failed", { code: "provider_unavailable", provider: job.provider });

  const contact = (await db.query(`select notify.job_contact($1::bigint) as c`, [job.id])).rows[0]
    ?.c as { kind: "phone" | "email"; value: string } | null | undefined;
  if (!contact || !contact.value) return finish(db, job, "no_contact");

  const tpl = (
    await db.query(`select notify.get_template($1, $2, $3, $4) as t`, [
      job.template_key,
      job.channel,
      job.locale,
      !adapter.real,
    ])
  ).rows[0]?.t as
    | {
        version: number;
        locale: "en" | "hi";
        body: string;
        variables: string[];
        dlt_template_id: string | null;
        provider_template_id: string | null;
      }
    | null
    | undefined;
  if (!tpl) return finish(db, job, "template_missing", { provider: adapter.name });

  let text: string;
  try {
    text = renderTemplate(tpl.body, tpl.variables, job.vars ?? {});
  } catch (err) {
    const code = err instanceof RenderError ? err.code : "template_error";
    return finish(db, job, "failed", {
      code,
      provider: adapter.name,
      templateVersion: tpl.version,
    });
  }

  const hash =
    deps.hashEnabled === false ? null : recipientHash(contact.kind, contact.value, deps.pepper);
  const result = await sendWithTimeout(
    adapter,
    {
      jobId: Number(job.id),
      channel: job.channel,
      to: contact.value,
      recipientKind: contact.kind,
      text,
      templateKey: job.template_key,
      locale: tpl.locale,
      dltTemplateId: tpl.dlt_template_id,
      providerTemplateId: tpl.provider_template_id,
      idempotencyKey: `job-${job.id}`,
    },
    deps.sendTimeoutMs ?? 15000,
  );
  const status = result.ok
    ? await finish(db, job, "sent", {
        provider: adapter.name,
        messageId: result.providerMessageId,
        templateVersion: tpl.version,
        hash,
        cost: result.costMicroInr,
        real: adapter.real,
      })
    : await finish(db, job, "failed", {
        retryable: result.retryable,
        provider: adapter.name,
        code: safeFailureCode(result.code),
        templateVersion: tpl.version,
        hash,
      });
  log.info(
    {
      jobId: job.id,
      template: job.template_key,
      channel: job.channel,
      attempt: job.attempt,
      result: status,
    },
    "notification job processed",
  );
  return status;
}

/** One pass: claim, process (a few at a time), return how many jobs were claimed. */
export async function dispatchOnce(deps: DispatcherDeps): Promise<number> {
  const log = deps.log ?? logger;
  const { rows } = await deps.db.query(`select * from notify.claim_jobs($1::int)`, [
    deps.batchSize ?? 20,
  ]);
  const jobs = rows as ClaimedJob[];
  const width = Math.max(1, deps.concurrency ?? 5);
  for (let i = 0; i < jobs.length; i += width) {
    const settled = await Promise.allSettled(
      jobs.slice(i, i + width).map((j) => processJob(j, deps)),
    );
    settled.forEach((s, k) => {
      if (s.status === "rejected") {
        // the job stays 'sending' and comes back when its lease runs out; the idempotency key stops a double send
        log.error(
          { err: s.reason, jobId: jobs[i + k]?.id },
          "notification job: report failed, lease will recover it",
        );
      }
    });
  }
  return jobs.length;
}

/** Starts the loop. Returns a stop function (no new pass starts after it is called). */
export function startNotifyDispatcher(intervalMs = 1000): () => void {
  const cfg = loadConfig();
  const providers = buildNotifyProviders(cfg);
  if (cfg.NODE_ENV === "production" && !cfg.NOTIFY_HASH_PEPPER) {
    logger.warn("NOTIFY_HASH_PEPPER is not set: the send log will not store a recipient hash");
  }
  if (providers.size === 0)
    logger.warn(
      "notify dispatcher: no provider registered; jobs will fail as provider_unavailable",
    );
  const deps: DispatcherDeps = {
    db: getPool() as unknown as Db,
    providers,
    pepper: cfg.NOTIFY_HASH_PEPPER,
    hashEnabled: cfg.NODE_ENV !== "production" || Boolean(cfg.NOTIFY_HASH_PEPPER),
    batchSize: cfg.NOTIFY_BATCH_SIZE,
    sendTimeoutMs: cfg.NOTIFY_SEND_TIMEOUT_MS,
  };
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    let n = 0;
    try {
      n = await dispatchOnce(deps);
    } catch (err) {
      logger.error({ err }, "notify dispatcher: pass failed");
    }
    if (!stopped)
      timer = setTimeout(() => void tick(), n >= (deps.batchSize ?? 20) ? 0 : intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
