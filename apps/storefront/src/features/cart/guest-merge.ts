import "server-only";
import { cookies } from "next/headers";
import { arr, rec, str } from "../../lib/rpc";
import type { createClient } from "../../lib/supabase/server";
import { clearGuestToken, readGuestToken } from "./guest";

// After a successful OTP sign-in: move the guest cart into the account (api.merge_guest_cart, C-55) and leave a
// short-lived note so /cart and /checkout can tell the customer what changed. The note holds only counts and
// product titles (no personal data) and is read by the server, never trusted for anything but display.

export const NOTICE_COOKIE = "korza_cart_notice";
const NOTICE_MAX_AGE_SECONDS = 600;
const MAX_TITLES = 5;

export type MergeNote = {
  /** Lines moved into the account cart unchanged. */
  added: number;
  /** Lines whose quantity was lowered (stock or the per-item limit). */
  capped: string[];
  /** Lines left out because the item is gone or out of stock. */
  dropped: string[];
};

const clip = (s: string) => (s.length > 60 ? `${s.slice(0, 57)}...` : s);
const titlesOf = (v: unknown, what: string) =>
  arr(v, what)
    .map((x) => clip(str(rec(x, what)["title"] ?? "", "title")))
    .slice(0, MAX_TITLES);

function parseMerge(data: unknown): MergeNote & { total: number } {
  const o = rec(data, "merge result");
  const merged = arr(o["merged"], "merged");
  const capped = arr(o["capped"], "capped");
  const dropped = arr(o["dropped"], "dropped");
  return {
    added: merged.length,
    capped: titlesOf(capped, "capped"),
    dropped: titlesOf(dropped, "dropped"),
    total: merged.length + capped.length + dropped.length,
  };
}

/** Never throws and never blocks sign-in: on failure the guest cookie stays and the visitor still signs in. */
export async function mergeGuestCartAfterSignIn(
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<void> {
  try {
    const token = await readGuestToken();
    if (!token) return;
    const { data, error } = await supabase
      .schema("api")
      .rpc("merge_guest_cart", { p_token: token });
    if (error) return;
    const note = parseMerge(data);
    await clearGuestToken();
    if (note.total === 0) return;
    (await cookies()).set(
      NOTICE_COOKIE,
      JSON.stringify({
        added: note.added,
        capped: note.capped,
        dropped: note.dropped,
      } satisfies MergeNote),
      {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        path: "/",
        maxAge: NOTICE_MAX_AGE_SECONDS,
      },
    );
  } catch {
    // keep the guest token: the cart is not lost, only not merged yet
  }
}

export function parseNote(raw: string | undefined): MergeNote | null {
  if (!raw) return null;
  try {
    const o = rec(JSON.parse(raw), "note");
    const added = o["added"];
    if (typeof added !== "number" || !Number.isInteger(added) || added < 0) return null;
    const list = (v: unknown) =>
      arr(v, "titles")
        .map((x) => clip(str(x, "title")))
        .slice(0, MAX_TITLES);
    return { added, capped: list(o["capped"]), dropped: list(o["dropped"]) };
  } catch {
    return null;
  }
}
