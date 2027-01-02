import { isLocale } from "@korza/i18n";
import { NextResponse, type NextRequest } from "next/server";
import { localePath } from "../../../../../../features/catalog/paths";
import { parseOpen } from "../../../../../../features/inbox/core";
import { callRpc } from "../../../../../../lib/rpc";

// Opening an inbox line: mark it read on the server, then send the browser on to the order, return or ticket (303). Marking happens only when
// the person actually follows the link (the inbox links here with prefetch off), never on list render. api.mark_inbox_read is idempotent and
// only touches the caller's own rows, so a repeat (double click, strict mode, a retry) changes nothing. A failed mark never blocks the
// navigation: the person still reaches the page, and the line stays unread (Mark all as read remains). The destination is rebuilt from a
// validated kind and uuid, never taken from the query, so this cannot be an open redirect.
export async function GET(req: NextRequest, ctx: { params: Promise<{ locale: string }> }) {
  const { locale } = await ctx.params;
  if (!isLocale(locale)) return new NextResponse(null, { status: 404 });
  const sp = req.nextUrl.searchParams;
  const open = parseOpen({ id: sp.get("id"), t: sp.get("t"), e: sp.get("e") });
  if (!open) {
    return NextResponse.redirect(
      new URL(localePath(locale, "/account/inbox"), req.nextUrl.origin),
      303,
    );
  }
  try {
    await callRpc("mark_inbox_read", { p_ids: [open.id] });
  } catch {
    // navigate anyway
  }
  const res = NextResponse.redirect(new URL(localePath(locale, open.to), req.nextUrl.origin), 303);
  res.headers.set("Cache-Control", "private, no-store");
  return res;
}
