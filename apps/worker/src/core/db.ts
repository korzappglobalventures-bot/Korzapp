// Single shared pg Pool for the whole worker process. Fixed-size pool, session-mode / direct
// connection (never the transaction pooler) per docs/ARCHITECTURE.md section 3.2, since advisory
// locks (settlement/recon singleton guards, docs/DBSCHEMA.md section 4.3) need a stable session.
import { Pool, type PoolClient } from "pg";
import { loadConfig } from "./config.js";
import { buildPoolConfig } from "./db-config.js";
import { logger } from "./logger.js";

let pool: Pool | undefined;

export function getPool(): Pool {
  if (pool) return pool;
  const cfg = loadConfig();
  if (cfg.DATABASE_SSL === "no-verify") {
    logger.warn("DATABASE_SSL=no-verify: TLS certificate is NOT verified. Local development only.");
  }
  pool = new Pool(buildPoolConfig(cfg));
  pool.on("error", (err) => logger.error({ err }, "pg pool error (idle client)"));
  return pool;
}

/** Runs `fn` inside a single client/transaction; always rolls back on throw. */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}
