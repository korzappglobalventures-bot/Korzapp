// Shared database plumbing for the property tests (tests/property/README.md).
//
// Safety model: the suite is OFF unless PROPERTY_TESTS_DATABASE_URL is set (a dedicated variable, never DATABASE_URL, so
// a worker shell can not point it at a database by accident). When it is set the suite still REFUSES to start unless
// PROPERTY_TESTS_ALLOW=1 is also set and the URL does not look like production. The URL is never printed.
//
// `pg` is a dependency of apps/worker only (no new dependencies are allowed), so it is resolved from there and typed
// with the small structural interfaces below instead of @types/pg.
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export interface QueryResult<R> {
  rows: R[];
  rowCount: number | null;
}

export interface Queryable {
  query<R = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
}

export interface PoolClientLike extends Queryable {
  release(): void;
}

export interface PoolLike extends Queryable {
  connect(): Promise<PoolClientLike>;
  end(): Promise<void>;
  on(event: "error", listener: (err: Error) => void): unknown;
}

interface PgModule {
  Pool: new (config: {
    connectionString: string;
    max: number;
    ssl: false | { rejectUnauthorized: boolean };
    statement_timeout: number;
    idle_in_transaction_session_timeout: number;
  }) => PoolLike;
}

export interface PropertyDbConfig {
  connectionString: string;
  ssl: false | { rejectUnauthorized: boolean };
  poolMax: number;
  seed: number | undefined;
}

// Removes the URL parameters that pg-connection-string turns into its own ssl config (they would override `ssl`).
function stripSslParams(url: string): string {
  const q = url.indexOf("?");
  if (q === -1) return url;
  const params = new URLSearchParams(url.slice(q + 1));
  for (const key of ["sslmode", "ssl", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"])
    params.delete(key);
  const rest = params.toString();
  return rest ? `${url.slice(0, q)}?${rest}` : url.slice(0, q);
}

/**
 * Returns null when the suite is not enabled (tests skip). Throws, without echoing the URL, when it is enabled
 * but unsafe. Env: PROPERTY_TESTS_DATABASE_URL, PROPERTY_TESTS_ALLOW=1, PROPERTY_TESTS_DATABASE_SSL=disable|no-verify
 * (default no-verify, dev only, same reason as apps/worker), PROPERTY_TESTS_POOL_MAX (default 8),
 * PROPERTY_TESTS_SEED (replay a failing fast-check seed).
 */
export function loadPropertyDbConfig(
  env: NodeJS.ProcessEnv = process.env,
): PropertyDbConfig | null {
  const url = env["PROPERTY_TESTS_DATABASE_URL"];
  if (url === undefined || url.trim() === "") return null;
  if (env["PROPERTY_TESTS_ALLOW"] !== "1") {
    throw new Error(
      "property tests: PROPERTY_TESTS_DATABASE_URL is set but PROPERTY_TESTS_ALLOW=1 is not. Refusing to touch a database. " +
        "These tests WRITE permanent rows (stock, movements, accounts); use the hosted DEV database only.",
    );
  }
  if (/prod/i.test(url)) {
    throw new Error(
      "property tests: the database URL looks like production (contains 'prod'). Refusing to run.",
    );
  }
  const sslMode = env["PROPERTY_TESTS_DATABASE_SSL"] ?? "no-verify";
  if (sslMode !== "disable" && sslMode !== "no-verify") {
    throw new Error(
      "property tests: PROPERTY_TESTS_DATABASE_SSL must be 'disable' or 'no-verify'.",
    );
  }
  const poolMax = Number(env["PROPERTY_TESTS_POOL_MAX"] ?? "8");
  if (!Number.isInteger(poolMax) || poolMax < 2 || poolMax > 40) {
    throw new Error("property tests: PROPERTY_TESTS_POOL_MAX must be an integer between 2 and 40.");
  }
  const seedText = env["PROPERTY_TESTS_SEED"];
  const seed = seedText === undefined || seedText === "" ? undefined : Number(seedText);
  if (seed !== undefined && !Number.isInteger(seed)) {
    throw new Error("property tests: PROPERTY_TESTS_SEED must be an integer.");
  }
  return {
    connectionString: stripSslParams(url.trim()),
    ssl: sslMode === "disable" ? false : { rejectUnauthorized: false },
    poolMax,
    seed,
  };
}

export function createPool(config: PropertyDbConfig): PoolLike {
  const require = createRequire(
    fileURLToPath(new URL("../../../apps/worker/package.json", import.meta.url)),
  );
  const { Pool } = require("pg") as PgModule;
  const pool = new Pool({
    connectionString: config.connectionString,
    max: config.poolMax,
    ssl: config.ssl,
    statement_timeout: 30_000,
    idle_in_transaction_session_timeout: 60_000,
  });
  pool.on("error", () => undefined); // an idle client dropped by the pooler must not crash the run
  return pool;
}

/** fast-check parameters: `seed` only when PROPERTY_TESTS_SEED is set (fast-check prints the seed on failure). */
export function fcParams(
  config: PropertyDbConfig,
  numRuns: number,
): { numRuns: number; seed?: number } {
  return config.seed === undefined ? { numRuns } : { numRuns, seed: config.seed };
}
