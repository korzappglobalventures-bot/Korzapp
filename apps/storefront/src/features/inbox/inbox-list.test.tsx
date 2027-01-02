import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("./actions", () => ({ markAllInboxRead: vi.fn() }));

import { wave3T } from "../wave3/wave3-t";
import { InboxList } from "./inbox-list";
import type { InboxPage } from "./types";

const ID = "5a22ef3e-aa1c-47a0-86e0-31da7126073f";
const page = (over: Partial<InboxPage> = {}): InboxPage => ({
  unreadCount: 1,
  next: null,
  items: [
    {
      id: "a1111111-1111-4111-8111-111111111111",
      kind: "order_delivered",
      entityType: "order",
      entityId: ID,
      params: { order_no: "42", shop: "Asha <b>Crafts</b>" },
      createdAt: "2026-12-24T10:00:00+00:00",
      read: false,
    },
    {
      id: "b2222222-2222-4222-8222-222222222222",
      kind: "return_update",
      entityType: "return",
      entityId: ID,
      params: { status: "refunded", code: "R5A22EF3E" },
      createdAt: "2026-12-23T10:00:00+00:00",
      read: true,
    },
  ],
  ...over,
});
const render = (locale: "en" | "hi", p: InboxPage, unreadOnly = false) =>
  renderToStaticMarkup(
    <InboxList
      locale={locale}
      t={wave3T(locale)}
      page={p}
      unreadOnly={unreadOnly}
      basePath="/account/inbox"
    />,
  );

describe("InboxList", () => {
  it("links an unread line through the open route (marks read on open) and a read line straight to its page", () => {
    const out = render("en", page());
    expect(out).toContain(
      `href="/account/inbox/open?id=a1111111-1111-4111-8111-111111111111&amp;t=order&amp;e=${ID}"`,
    );
    expect(out).toContain(`href="/account/returns/${ID}"`);
  });
  it("shows each line as a link, with the sentence built from the kind", () => {
    const out = render("en", page());
    expect(out).toContain("A refund was recorded for return R5A22EF3E.");
  });
  it("never lets the shop name act as markup", () => {
    const out = render("en", page());
    expect(out).not.toContain("<b>Crafts");
    expect(out).toContain("Asha &lt;b&gt;Crafts&lt;/b&gt;");
  });
  it("has no per-line Mark as read button, and offers Mark all as read only when something is unread", () => {
    const out = render("en", page());
    expect(out).not.toContain("Mark as read</button>");
    expect(out).toContain("Mark all as read");
    expect(out).toContain("1 unread");
    const none = render("en", page({ unreadCount: 0, items: page().items.slice(1) }));
    expect(none).not.toContain("Mark all as read");
  });
  it("links to older updates, keeping the unread filter", () => {
    const next = { created_at: "2026-12-23T10:00:00+00:00", id: ID };
    const out = render("en", page({ next }), true);
    expect(out).toContain("Older updates");
    expect(out).toContain("unread=1");
    expect(out).toContain("after=");
  });
  it("writes Hindi sentences in hi", () => {
    const out = render("hi", page());
    expect(out).toContain("डिलीवर हो गया");
    expect(out).toContain('href="/hi/account/inbox/open?id=');
  });
});
