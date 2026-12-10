import "server-only";
import { createClient } from "./supabase/server";

/** A failed `api.*` RPC. `code` is the stable error code (the raised message), `detail` the DETAIL text. */
export class RpcError extends Error {
  readonly code: string;
  readonly detail: string | null;
  constructor(code: string, detail: string | null = null) {
    super(code);
    this.name = "RpcError";
    this.code = code;
    this.detail = detail;
  }
}

/** True when the failure means "there is no signed-in user", so the caller should send them to sign in. */
export function isAuthError(e: unknown): boolean {
  return (
    e instanceof RpcError &&
    (e.code === "forbidden" || e.code === "not_authenticated" || e.code === "permission denied")
  );
}

/**
 * Calls `api.<name>` with the signed-in cookie client (never cached: it carries the user's data).
 * Throws RpcError. PostgREST permission failures (anon role has no EXECUTE) are folded into
 * the "permission denied" auth code so one check covers both.
 */
export async function callRpc(name: string, args?: Record<string, unknown>): Promise<unknown> {
  const supabase = await createClient();
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) {
    const code = error.code === "42501" ? "permission denied" : error.message;
    throw new RpcError(code, error.details ?? null);
  }
  return data;
}

// ---- tiny validators: throw ShapeError when the jsonb is not the documented shape ---------------

export class ShapeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ShapeError";
  }
}
export type Json = Record<string, unknown>;

export function rec(v: unknown, what: string): Json {
  if (typeof v !== "object" || v === null || Array.isArray(v))
    throw new ShapeError(`unexpected ${what}`);
  return v as Json;
}
export function arr(v: unknown, what: string): unknown[] {
  if (!Array.isArray(v)) throw new ShapeError(`unexpected ${what}`);
  return v;
}
export function str(v: unknown, what: string): string {
  if (typeof v !== "string") throw new ShapeError(`unexpected ${what}`);
  return v;
}
export function num(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isFinite(v)) throw new ShapeError(`unexpected ${what}`);
  return v;
}
export function bool(v: unknown, what: string): boolean {
  if (typeof v !== "boolean") throw new ShapeError(`unexpected ${what}`);
  return v;
}
export const optStr = (v: unknown, what: string) => (v == null ? null : str(v, what));
export const optNum = (v: unknown, what: string) => (v == null ? null : num(v, what));
