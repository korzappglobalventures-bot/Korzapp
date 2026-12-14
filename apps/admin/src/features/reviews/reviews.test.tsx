import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapReviewsError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const PRODUCT = "d7700000-0000-7000-8000-000000000001";
const review = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  product_id: PRODUCT,
  product_title: "Blue Pot",
  seller_id: "s1",
  rating: 4,
  title: "Nice",
  body: "Good pot, arrived safely",
  language: "en",
  verified_purchase: true,
  media_count: 0,
  reviewer: "Asha",
  created_at: "2026-12-12T10:00:00Z",
  own_content: false,
  ...over,
});
const q = (kind: string, items: unknown[]) => ({ kind, total: items.length, items, next: null });

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    if (!h) return { data: null, error: { message: "unexpected rpc " + name } };
    const out = h((args ?? {}) as Record<string, unknown>);
    return out instanceof Error
      ? { data: null, error: { message: out.message } }
      : { data: out, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("review error mapping", () => {
  it("maps server codes", () => {
    expect(mapReviewsError(new Error("own_content"))).toBe("ownContent");
    expect(mapReviewsError(new Error("invalid_state"))).toBe("notPending");
    expect(mapReviewsError(new Error("forbidden"))).toBe("forbidden");
  });
});

describe("admin review moderation", () => {
  it("lists pending reviews with a link to the product, and publishes one", async () => {
    serve({
      review_moderation_queue: (a) => q(a.p_kind as string, [review()]),
      review_moderate: () => ({ kind: "review", id: "r1", status: "published" }),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    expect(await screen.findByText("Good pot, arrived safely")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Blue Pot" }).getAttribute("href")).toBe(
      `/moderation/${PRODUCT}`,
    );
    await user.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(calls("review_moderate")).toHaveLength(1));
    expect(calls("review_moderate")[0]![1]).toEqual({
      p_kind: "review",
      p_id: "r1",
      p_action: "publish",
      p_reason: null,
    });
  });

  it("will not reject without a reason, then sends the reason", async () => {
    serve({
      review_moderation_queue: (a) => q(a.p_kind as string, [review()]),
      review_moderate: () => ({ kind: "review", id: "r1", status: "rejected" }),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    await screen.findByText("Good pot, arrived safely");
    await user.click(screen.getByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Reject with this reason" }));
    expect(await screen.findByText("Write a reason of 3 to 500 characters.")).toBeTruthy();
    expect(calls("review_moderate")).toHaveLength(0);
    await user.type(
      screen.getByLabelText(/^Reason \(shown in the audit trail\)/),
      "Abusive language",
    );
    await user.click(screen.getByRole("button", { name: "Reject with this reason" }));
    await waitFor(() => expect(calls("review_moderate")).toHaveLength(1));
    expect(calls("review_moderate")[0]![1]).toEqual({
      p_kind: "review",
      p_id: "r1",
      p_action: "reject",
      p_reason: "Abusive language",
    });
  });

  it("switches to questions and answers, and disables the buttons on own content", async () => {
    serve({
      review_moderation_queue: (a) =>
        a.p_kind === "question"
          ? q("question", [
              {
                id: "q1",
                product_id: PRODUCT,
                product_title: "Blue Pot",
                body: "Is it dishwasher safe?",
                asker: "Ravi",
                created_at: "2026-12-12T10:00:00Z",
                own_content: true,
              },
            ])
          : q(a.p_kind as string, []),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    await user.click(await screen.findByRole("tab", { name: /Questions/ }));
    expect(await screen.findByText("Is it dishwasher safe?")).toBeTruthy();
    expect(screen.getByText("You wrote this, so another moderator has to decide.")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Publish" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    await user.click(screen.getByRole("tab", { name: /Answers/ }));
    expect(await screen.findByText("Nothing is waiting for review.")).toBeTruthy();
    expect(
      calls("review_moderation_queue").some(
        (c) => (c[1] as { p_kind: string }).p_kind === "answer",
      ),
    ).toBe(true);
  });

  it("explains when someone else decided first", async () => {
    serve({
      review_moderation_queue: (a) => q(a.p_kind as string, [review()]),
      review_moderate: () => new Error("invalid_state"),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    await user.click(await screen.findByRole("button", { name: "Publish" }));
    expect(await screen.findByText(/Someone else already decided/)).toBeTruthy();
  });

  it("lists published reviews under a Published tab and removes one with a reason", async () => {
    serve({
      review_moderation_queue: (a) => q(a.p_kind as string, []),
      review_moderation_published: (a) =>
        a.p_kind === "review"
          ? q("review", [review({ id: "r9", body: "Live review text" })])
          : q(a.p_kind as string, []),
      review_moderate: () => ({ kind: "review", id: "r9", status: "removed" }),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    expect(await screen.findByText("Nothing is waiting for review.")).toBeTruthy();
    expect(calls("review_moderation_published")).toHaveLength(0);
    await user.click(screen.getByRole("tab", { name: "Published" }));
    expect(await screen.findByText("Live review text")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Publish" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    await user.click(screen.getByRole("button", { name: "Remove with this reason" }));
    expect(await screen.findByText("Write a reason of 3 to 500 characters.")).toBeTruthy();
    expect(calls("review_moderate")).toHaveLength(0);
    await user.type(
      screen.getByLabelText(/^Reason \(shown in the audit trail\)/),
      "Contains a phone number",
    );
    await user.click(screen.getByRole("button", { name: "Remove with this reason" }));
    await waitFor(() => expect(calls("review_moderate")).toHaveLength(1));
    expect(calls("review_moderate")[0]![1]).toEqual({
      p_kind: "review",
      p_id: "r9",
      p_action: "remove",
      p_reason: "Contains a phone number",
    });
  });

  it("disables Remove on the moderator's own published content and shows the empty state", async () => {
    serve({
      review_moderation_queue: (a) => q(a.p_kind as string, []),
      review_moderation_published: (a) =>
        a.p_kind === "review"
          ? q("review", [review({ own_content: true })])
          : q(a.p_kind as string, []),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    await user.click(await screen.findByRole("tab", { name: "Published" }));
    expect(
      ((await screen.findByRole("button", { name: "Remove" })) as HTMLButtonElement).disabled,
    ).toBe(true);
    await user.click(screen.getByRole("tab", { name: /Questions/ }));
    expect(await screen.findByText("Nothing is published yet.")).toBeTruthy();
    expect(
      calls("review_moderation_published").some(
        (c) => (c[1] as { p_kind: string }).p_kind === "question",
      ),
    ).toBe(true);
  });
});
