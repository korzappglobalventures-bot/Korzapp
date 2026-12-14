// Data export runner (DPDP access request; docs/DBSCHEMA.md C-63). One pass:
//   1. claim a queued request (compliance.claim_data_export: the user comes from the request row, never from input)
//   2. build the JSON in SQL (compliance.build_export reads only that user's own data)
//   3. upload it to the private `data-exports` bucket with the service-role key (built-in fetch, no new dependency)
//   4. mark it ready (complete_data_export checks the path shape and sets the 7-day expiry from config)
// A failure puts the request back in the queue (fail_data_export) until three attempts are used. The expiry pass deletes the files
// whose time is up and marks the requests expired. The file body and the customer's data are never logged: only ids and error classes.
import { getPool } from "../../core/db.js";
import { logger } from "../../core/logger.js";
import type { Db, Log } from "../../payments/types.js";

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number }>;

export interface ExportDeps {
  db: Db;
  fetch: FetchLike;
  supabaseUrl: string;
  serviceKey: string;
  logger: Log;
}

export interface ExportPassSummary {
  built: number;
  failed: number;
  expired: number;
  expireErrors: number;
}

const BUCKET = "data-exports";
const EXPIRE_LIMIT = 50;
const MAX_BUILDS_PER_PASS = 10;

function objectUrl(base: string, path: string): string {
  // Paths are server-made (`users/<uuid>/exports/<uuid>.json`); encode each segment anyway.
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${base.replace(/\/+$/, "")}/storage/v1/object/${BUCKET}/${encoded}`;
}

function authHeaders(key: string): Record<string, string> {
  return { authorization: `Bearer ${key}`, apikey: key };
}

async function buildOne(deps: ExportDeps): Promise<"none" | "built" | "failed"> {
  const { rows } = await deps.db.query(`select compliance.claim_data_export() as c`);
  const claim = (rows[0] as { c?: { request_id: string; file_path: string } | null } | undefined)
    ?.c;
  if (!claim) return "none";
  try {
    const built = await deps.db.query(`select compliance.build_export($1::uuid) as j`, [
      claim.request_id,
    ]);
    const body = JSON.stringify((built.rows[0] as { j: unknown }).j, null, 2);
    const res = await deps.fetch(objectUrl(deps.supabaseUrl, claim.file_path), {
      method: "POST",
      headers: {
        ...authHeaders(deps.serviceKey),
        "content-type": "application/json",
        "x-upsert": "true",
      },
      body,
    });
    if (!res.ok) throw new Error(`upload_status_${res.status}`);
    await deps.db.query(`select compliance.complete_data_export($1::uuid, $2, $3::bigint)`, [
      claim.request_id,
      claim.file_path,
      Buffer.byteLength(body, "utf8"),
    ]);
    deps.logger.info({ request_id: claim.request_id }, "data export: file ready");
    return "built";
  } catch (err) {
    const errorClass = err instanceof Error ? err.message.slice(0, 40) : "unknown";
    deps.logger.error(
      { request_id: claim.request_id, error: errorClass },
      "data export: build failed, back in the queue",
    );
    // The file may already be uploaded (for example complete_data_export refused because the account was erased meanwhile):
    // remove it so no orphan holding personal data is left in the bucket. Best effort; a 404 is fine. If this delete fails too, the storage
    // orphan sweep (platform/jobs/storage-orphan-sweep.ts, C-100) removes the file after its grace period: a data-exports file is referenced
    // only while its request is requested, building or ready.
    try {
      await deps.fetch(objectUrl(deps.supabaseUrl, claim.file_path), {
        method: "DELETE",
        headers: authHeaders(deps.serviceKey),
      });
    } catch {
      /* the next failure or the expiry pass will not see it; the bucket policy keeps it owner-only */
    }
    await deps.db.query(`select compliance.fail_data_export($1::uuid, $2)`, [
      claim.request_id,
      errorClass.replace(/[^a-z0-9_]/gi, "_"),
    ]);
    return "failed";
  }
}

async function expireOld(deps: ExportDeps, s: ExportPassSummary): Promise<void> {
  const { rows } = await deps.db.query(
    `select request_id, file_path from compliance.list_expired_exports($1::int)`,
    [EXPIRE_LIMIT],
  );
  for (const r of rows as Array<{ request_id: string; file_path: string | null }>) {
    try {
      if (r.file_path) {
        const res = await deps.fetch(objectUrl(deps.supabaseUrl, r.file_path), {
          method: "DELETE",
          headers: authHeaders(deps.serviceKey),
        });
        // 404 = the object is already gone: the request can still be marked expired.
        if (!res.ok && res.status !== 404) throw new Error(`delete_status_${res.status}`);
      }
      await deps.db.query(`select compliance.mark_export_expired($1::uuid)`, [r.request_id]);
      s.expired += 1;
    } catch (err) {
      s.expireErrors += 1;
      deps.logger.error(
        {
          request_id: r.request_id,
          error: err instanceof Error ? err.message.slice(0, 40) : "unknown",
        },
        "data export: expiry left for the next pass",
      );
    }
  }
}

/** One pass: build queued exports (bounded), then remove expired files. Throws only if the database cannot be read. */
export async function runDataExportsOnce(deps: ExportDeps): Promise<ExportPassSummary> {
  const s: ExportPassSummary = { built: 0, failed: 0, expired: 0, expireErrors: 0 };
  for (let i = 0; i < MAX_BUILDS_PER_PASS; i += 1) {
    const r = await buildOne(deps);
    if (r === "none") break;
    if (r === "built") s.built += 1;
    else s.failed += 1;
  }
  await expireOld(deps, s);
  return s;
}

/** Starts the pass loop (every `intervalMs`); returns a stop function. Runs the expiry pass on the same schedule (it is cheap). */
export function startDataExportRunner(
  cfg: { supabaseUrl: string; serviceKey: string },
  intervalMs = 15000,
): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    try {
      const client = await getPool().connect();
      try {
        await runDataExportsOnce({
          db: client,
          fetch: (url, init) => fetch(url, init),
          supabaseUrl: cfg.supabaseUrl,
          serviceKey: cfg.serviceKey,
          logger,
        });
      } finally {
        client.release();
      }
    } catch (err) {
      logger.error({ err }, "data export: pass failed");
    }
    if (!stopped) timer = setTimeout(() => void tick(), intervalMs);
  };
  void tick();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
