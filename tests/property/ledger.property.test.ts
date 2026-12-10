// Property P1: every ledger entry nets to zero (docs/PHASES.md 5.3 Tests row, docs/05-system-design.md section 16,
// supabase/migrations/0010_ledger.sql). Runs against a real Postgres, see tests/property/README.md.
//
// Every case runs in ONE transaction that is ALWAYS rolled back, and `set constraints all immediate` is issued inside it,
// so the deferred balance constraint trigger (normally fired at COMMIT) is genuinely exercised without leaving any
// journal rows. Only the fixed test accounts (setup) are committed; ledger.account is append-only and they are idempotent.
import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createPool,
  fcParams,
  loadPropertyDbConfig,
  type PoolLike,
  type PropertyDbConfig,
  type Queryable,
} from "./support/db";

const config = loadPropertyDbConfig();
const NUM_RUNS = 50;
const ACTOR = "00000000-0000-7000-8000-0000000000f1"; // created_by: a fixed system actor (no FK, 0010)
const SELLER_1 = "f0a1c000-0000-7000-a000-000000000001";
const SELLER_2 = "f0a1c000-0000-7000-a000-000000000002";
const CUSTOMER_1 = "f0a1c000-0000-7000-a000-0000000000c1";

type Side = "D" | "C";
interface AccountSpec {
  code: string;
  ownerType: "platform" | "seller" | "customer";
  ownerId: string | null;
  normalSide: "debit" | "credit";
}
// The platform rows match the 0014 seed (on conflict do nothing); the rest are per-test owners with fixed ids.
const ACCOUNTS: readonly AccountSpec[] = [
  { code: "pa_escrow_clearing", ownerType: "platform", ownerId: null, normalSide: "debit" },
  { code: "commission_revenue", ownerType: "platform", ownerId: null, normalSide: "credit" },
  { code: "gst_output_on_fees", ownerType: "platform", ownerId: null, normalSide: "credit" },
  { code: "gateway_fee_expense", ownerType: "platform", ownerId: null, normalSide: "debit" },
  { code: "seller_payable", ownerType: "seller", ownerId: SELLER_1, normalSide: "credit" },
  { code: "seller_receivable", ownerType: "seller", ownerId: SELLER_1, normalSide: "debit" },
  { code: "seller_reserve", ownerType: "seller", ownerId: SELLER_1, normalSide: "credit" },
  { code: "seller_payable", ownerType: "seller", ownerId: SELLER_2, normalSide: "credit" },
  {
    code: "customer_order_liability",
    ownerType: "customer",
    ownerId: CUSTOMER_1,
    normalSide: "credit",
  },
  {
    code: "wallet_credit_liability",
    ownerType: "customer",
    ownerId: CUSTOMER_1,
    normalSide: "credit",
  },
];
const KINDS = [
  "sale",
  "fee",
  "refund",
  "netting",
  "adjustment",
  "payout",
  "deposit",
  "capture",
] as const;

interface Line {
  acct: number; // index into ACCOUNTS
  dir: Side;
  amount: number; // paise, integer, > 0
}

// ---------- generators ----------
const lineArb: fc.Arbitrary<Line> = fc.record({
  acct: fc.integer({ min: 0, max: ACCOUNTS.length - 1 }),
  dir: fc.constantFrom<Side>("D", "C"),
  amount: fc.integer({ min: 1, max: 1_000_000_000_000 }),
});

/** 2-6 lines, balanced by construction: 1-5 free lines plus (unless already even) one line that cancels the net. */
const balancedArb: fc.Arbitrary<Line[]> = fc
  .tuple(
    fc.array(lineArb, { minLength: 1, maxLength: 5 }),
    fc.integer({ min: 0, max: ACCOUNTS.length - 1 }),
  )
  .map(([free, acct]) => {
    const net = free.reduce((s, l) => s + (l.dir === "D" ? l.amount : -l.amount), 0);
    if (net === 0) return free;
    return [
      ...free,
      { acct, dir: net > 0 ? ("C" as const) : ("D" as const), amount: Math.abs(net) },
    ];
  });

type Mutation = "bump" | "drop" | "single";
function mutate(lines: Line[], pick: number, delta: number, mode: Mutation): Line[] {
  const i = pick % lines.length;
  if (mode === "bump")
    return lines.map((l, k) => (k === i ? { ...l, amount: l.amount + delta } : l));
  if (mode === "drop") return lines.filter((_, k) => k !== i);
  return lines.slice(0, 1);
}

/** A balanced set broken three ways: one amount raised, one line dropped, or reduced to a single line. */
const unbalancedArb: fc.Arbitrary<Line[]> = fc
  .tuple(
    balancedArb,
    fc.nat(),
    fc.integer({ min: 1, max: 1_000_000 }),
    fc.constantFrom<Mutation>("bump", "drop", "single"),
  )
  .map(([lines, pick, delta, mode]) => mutate(lines, pick, delta, mode));

// ---------- model ----------
function totals(lines: Line[]): { d: bigint; c: bigint } {
  let d = 0n;
  let c = 0n;
  for (const l of lines) {
    if (l.dir === "D") d += BigInt(l.amount);
    else c += BigInt(l.amount);
  }
  return { d, c };
}
function isBalanced(lines: Line[]): boolean {
  const { d, c } = totals(lines);
  return lines.length >= 2 && d === c;
}

// ---------- db helpers ----------
async function inRolledBackTx<T>(pool: PoolLike, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    return await fn(client);
  } finally {
    await client.query("rollback").catch(() => undefined);
    client.release();
  }
}

function accountId(ids: readonly string[], idx: number): string {
  const id = ids[idx];
  if (id === undefined) throw new Error(`no account fixture at index ${idx}`);
  return id;
}

function toJsonLines(ids: readonly string[], lines: Line[]): string {
  return JSON.stringify(
    lines.map((l) => ({
      account_id: accountId(ids, l.acct),
      [l.dir === "D" ? "d" : "c"]: l.amount,
    })),
  );
}

interface EntryRef {
  entry_id: string;
  at: string; // timestamptz as text: a JS Date would lose microseconds
  status: string;
  replayed: boolean;
}
async function postEntry(
  tx: Queryable,
  key: string,
  kind: string,
  status: string,
  jsonLines: string,
): Promise<EntryRef> {
  const res = await tx.query<EntryRef>(
    `select entry_id::text as entry_id, entry_created_at::text as at, status, replayed
       from ledger.post_entry($1::text, $2::text, $3::text, now(), 'property', $1::text, $4::jsonb, $5::uuid)`,
    [key, kind, status, jsonLines, ACTOR],
  );
  const row = res.rows[0];
  if (row === undefined) throw new Error("post_entry returned no row");
  return row;
}

async function readBalances(
  tx: Queryable,
  accountIds: string[],
): Promise<Map<string, { posted: bigint; pending: bigint }>> {
  const res = await tx.query<{ account_id: string; posted: string; pending: string }>(
    `select account_id::text as account_id, sum(posted_paise)::text as posted, sum(pending_paise)::text as pending
       from ledger.account_balance where account_id = any($1::bigint[]) group by account_id`,
    [accountIds],
  );
  const out = new Map<string, { posted: bigint; pending: bigint }>();
  for (const r of res.rows)
    out.set(r.account_id, { posted: BigInt(r.posted), pending: BigInt(r.pending) });
  return out;
}

describe.skipIf(config === null)("ledger property: every entry nets to zero", () => {
  let pool: PoolLike;
  let cfg: PropertyDbConfig;
  let ids: string[] = [];

  beforeAll(async () => {
    if (config === null) throw new Error("unreachable: suite is skipped without config");
    cfg = config;
    pool = createPool(cfg);
    await pool.query(
      `insert into ledger.account (code, owner_type, owner_id, normal_side)
         select * from unnest($1::text[], $2::text[], $3::uuid[], $4::text[])
       on conflict do nothing`,
      [
        ACCOUNTS.map((a) => a.code),
        ACCOUNTS.map((a) => a.ownerType),
        ACCOUNTS.map((a) => a.ownerId),
        ACCOUNTS.map((a) => a.normalSide),
      ],
    );
    ids = [];
    for (const a of ACCOUNTS) {
      const res = await pool.query<{ id: string }>(
        `select id::text as id from ledger.account where code = $1 and owner_type = $2 and owner_id is not distinct from $3::uuid`,
        [a.code, a.ownerType, a.ownerId],
      );
      const row = res.rows[0];
      if (row === undefined) throw new Error(`ledger account fixture missing: ${a.code}`);
      ids.push(row.id);
    }
  }, 60_000);

  afterAll(async () => {
    await pool?.end();
  });

  it("a balanced entry posts, sum(D) = sum(C), balances move by the signed sums, and a replay is a no-op", async () => {
    await fc.assert(
      fc.asyncProperty(
        balancedArb,
        fc.constantFrom("posted", "pending"),
        fc.constantFrom(...KINDS),
        async (lines, status, kind) => {
          await inRolledBackTx(pool, async (tx) => {
            const key = `property:ledger:${randomUUID()}`;
            const json = toJsonLines(ids, lines);
            const touched = [
              ...new Set(
                lines
                  .filter((l) => ACCOUNTS[l.acct]?.ownerId != null)
                  .map((l) => accountId(ids, l.acct)),
              ),
            ];
            const before = await readBalances(tx, touched);

            const first = await postEntry(tx, key, kind, status, json);
            expect(first.replayed).toBe(false);
            expect(first.status).toBe(status);

            // fire the deferred constraint trigger now instead of at COMMIT
            await tx.query("set constraints all immediate");

            const sums = await tx.query<{ d: string; c: string; n: number }>(
              `select coalesce(sum(amount_paise) filter (where direction = 'D'), 0)::text as d,
                        coalesce(sum(amount_paise) filter (where direction = 'C'), 0)::text as c,
                        count(*)::int as n
                   from ledger.journal_line where entry_id = $1::bigint and entry_created_at = $2::timestamptz`,
              [first.entry_id, first.at],
            );
            const s = sums.rows[0];
            expect(s).toBeDefined();
            expect(BigInt(s?.d ?? "-1")).toBe(BigInt(s?.c ?? "-2")); // the invariant
            expect(BigInt(s?.d ?? "-1")).toBe(totals(lines).d); // and it equals what we asked for
            expect(s?.n).toBe(lines.length);

            // per-account balance delta == signed sum of the lines (normal side +, opposite side -)
            const expected = new Map<string, bigint>();
            for (const l of lines) {
              const spec = ACCOUNTS[l.acct];
              if (spec === undefined || spec.ownerId === null) continue;
              const sign = (l.dir === "D") === (spec.normalSide === "debit") ? 1n : -1n;
              const id = accountId(ids, l.acct);
              expected.set(id, (expected.get(id) ?? 0n) + sign * BigInt(l.amount));
            }
            const after = await readBalances(tx, touched);
            for (const [id, delta] of expected) {
              const b = before.get(id) ?? { posted: 0n, pending: 0n };
              const a = after.get(id) ?? { posted: 0n, pending: 0n };
              const moved = status === "posted" ? a.posted - b.posted : a.pending - b.pending;
              const other = status === "posted" ? a.pending - b.pending : a.posted - b.posted;
              expect(moved).toBe(delta);
              expect(other).toBe(0n);
            }

            // replay with the same idempotency key: same entry, nothing new written
            const again = await postEntry(tx, key, kind, status, json);
            expect(again.replayed).toBe(true);
            expect(again.entry_id).toBe(first.entry_id);
            const counts = await tx.query<{ keys: number; entries: number; lines: number }>(
              `select (select count(*) from ledger.journal_key where idempotency_key = $1)::int as keys,
                        (select count(*) from ledger.journal_entry where idempotency_key = $1)::int as entries,
                        (select count(*) from ledger.journal_line
                          where entry_id = $2::bigint and entry_created_at = $3::timestamptz)::int as lines`,
              [key, first.entry_id, first.at],
            );
            expect(counts.rows[0]).toEqual({ keys: 1, entries: 1, lines: lines.length });
          });
        },
      ),
      fcParams(cfg, NUM_RUNS),
    );
  }, 180_000);

  it("an unbalanced or one-sided entry is rejected with unbalanced_entry and leaves no rows", async () => {
    await fc.assert(
      fc.asyncProperty(unbalancedArb, async (lines) => {
        expect(isBalanced(lines)).toBe(false);
        await inRolledBackTx(pool, async (tx) => {
          const key = `property:ledger:bad:${randomUUID()}`;
          await tx.query("savepoint attempt");
          let failure: unknown = null;
          try {
            await postEntry(tx, key, "adjustment", "posted", toJsonLines(ids, lines));
          } catch (err) {
            failure = err;
          }
          await tx.query("rollback to savepoint attempt");
          expect(failure).toBeInstanceOf(Error);
          expect((failure as Error).message).toMatch(/^unbalanced_entry/);
          const left = await tx.query<{ n: number }>(
            `select ((select count(*) from ledger.journal_key where idempotency_key = $1)
                     + (select count(*) from ledger.journal_entry where idempotency_key = $1))::int as n`,
            [key],
          );
          expect(left.rows[0]?.n).toBe(0);
        });
      }),
      fcParams(cfg, NUM_RUNS),
    );
  }, 180_000);

  it("the deferred constraint trigger alone (rows inserted directly) rejects exactly the unbalanced entries", async () => {
    await fc.assert(
      fc.asyncProperty(fc.oneof(balancedArb, unbalancedArb), async (lines) => {
        await inRolledBackTx(pool, async (tx) => {
          const entry = await tx.query<{ id: string; at: string }>(
            `insert into ledger.journal_entry (idempotency_key, kind, status, effective_at, created_by)
               values ($1, 'adjustment', 'posted', now(), $2::uuid)
               returning id::text as id, created_at::text as at`,
            [`property:ledger:direct:${randomUUID()}`, ACTOR],
          );
          const e = entry.rows[0];
          if (e === undefined) throw new Error("direct journal_entry insert returned no row");
          await tx.query(
            `insert into ledger.journal_line (entry_id, entry_created_at, account_id, direction, amount_paise)
               select $1::bigint, $2::timestamptz, t.a, t.d, t.m
                 from unnest($3::bigint[], $4::text[], $5::bigint[]) as t(a, d, m)`,
            [
              e.id,
              e.at,
              lines.map((l) => accountId(ids, l.acct)),
              lines.map((l) => l.dir),
              lines.map((l) => String(l.amount)),
            ],
          );
          let failure: unknown = null;
          try {
            await tx.query("set constraints all immediate");
          } catch (err) {
            failure = err;
          }
          if (isBalanced(lines)) {
            expect(failure).toBeNull();
          } else {
            expect(failure).toBeInstanceOf(Error);
            expect((failure as Error).message).toMatch(/^unbalanced_entry/);
          }
        });
      }),
      fcParams(cfg, NUM_RUNS),
    );
  }, 180_000);
});
