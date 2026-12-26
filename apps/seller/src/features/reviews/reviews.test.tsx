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

const SELLER = "56770000-0000-7000-8000-000000000001";
const PRODUCT = "d5770000-0000-7000-8000-000000000001";
const review = (over: Record<string, unknown> = {}) => ({
  id: "r1",
  product_id: PRODUCT,
  product_title: "Blue Pot",
  rating: 5,
  title: "Lovely",
  body: "Arrived early",
  language: "en",
  status: "published",
  created_at: "2026-12-12T10:00:00Z",
  seller_reply: null,
  seller_replied_at: null,
  reviewer: "Asha",
  ...over,
});
const question = (over: Record<string, unknown> = {}) => ({
  id: "q1",
  product_id: PRODUCT,
  product_title: "Blue Pot",
  body: "Is it food safe?",
  created_at: "2026-12-12T10:00:00Z",
  answers: 0,
  ...over,
});
const page = (items: unknown[]) => ({ items, next: null });

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_notifications")
      return { data: { items: [], next: null, unread_count: 0 }, error: null };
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

describe("seller reviews", () => {
  it("maps server codes", () => {
    expect(mapReviewsError(new Error("already_replied"))).toBe("alreadyReplied");
    expect(mapReviewsError(new Error("invalid_state"))).toBe("notPublished");
  });

  it("lists reviews, replies to a published one, and filters by status", async () => {
    serve({
      seller_reviews: () =>
        page([
          review(),
          review({ id: "r2", status: "pending", body: "Not live yet" }),
          review({ id: "r3", seller_reply: "Thank you", body: "Replied already" }),
        ]),
      seller_reply_review: () => ({ id: "r1", seller_reply: "Thanks" }),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    expect(await screen.findByText("Arrived early")).toBeTruthy();
    expect(screen.getByText("You can reply once this review is published.")).toBeTruthy();
    expect(screen.getByText("Thank you")).toBeTruthy();
    // one reply box only: the published review without a reply
    await user.type(screen.getByLabelText(/^Your reply \(shown under the review/), "Thanks");
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(calls("seller_reply_review")).toHaveLength(1));
    expect(calls("seller_reply_review")[0]![1]).toEqual({ p_review_id: "r1", p_reply: "Thanks" });
    await user.selectOptions(screen.getByLabelText("Show"), "pending");
    await waitFor(() =>
      expect(
        calls("seller_reviews").some((c) => (c[1] as { p_status: string }).p_status === "pending"),
      ).toBe(true),
    );
  });

  it("refuses a one-letter reply without calling the server", async () => {
    serve({ seller_reviews: () => page([review()]) });
    const user = userEvent.setup();
    renderApp("/reviews");
    await screen.findByText("Arrived early");
    await user.type(screen.getByLabelText(/^Your reply \(shown under the review/), "a");
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    expect(await screen.findByText("Write between 2 and 2000 characters.")).toBeTruthy();
    expect(calls("seller_reply_review")).toHaveLength(0);
  });

  it("explains an already-replied refusal", async () => {
    serve({
      seller_reviews: () => page([review()]),
      seller_reply_review: () => new Error("already_replied"),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    await screen.findByText("Arrived early");
    await user.type(screen.getByLabelText(/^Your reply \(shown under the review/), "Thanks");
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    expect(await screen.findByText("You have already replied to this review.")).toBeTruthy();
  });

  it("shows the answers already given under a question, first name only", async () => {
    serve({
      seller_reviews: () => page([]),
      seller_questions: () =>
        page([
          question({
            answers: 2,
            answer_items: [
              {
                id: "a1",
                body: "Hand wash is best.",
                answered_at: "2026-12-12T10:00:00Z",
                answerer_type: "seller",
                answered_by_name: "Meera",
              },
              {
                id: "a2",
                body: "Staff note about care.",
                answered_at: "2026-12-12T11:00:00Z",
                answerer_type: "staff",
                answered_by_name: null,
              },
            ],
          }),
        ]),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    await user.click(await screen.findByRole("tab", { name: "Questions" }));
    expect(await screen.findByText("Hand wash is best.")).toBeTruthy();
    expect(screen.getByText(/^Meera \(Shop\)/)).toBeTruthy();
    expect(screen.getByText("Staff note about care.")).toBeTruthy();
    expect(screen.getByText(/^Korzapp · /)).toBeTruthy();
    expect(screen.getByRole("list", { name: "Answers so far" })).toBeTruthy();
  });

  it("answers a question as the seller and can show only unanswered ones", async () => {
    serve({
      seller_reviews: () => page([]),
      seller_questions: () => page([question()]),
      answer_question: () => ({ id: "a1", status: "published" }),
    });
    const user = userEvent.setup();
    renderApp("/reviews");
    await user.click(await screen.findByRole("tab", { name: "Questions" }));
    expect(await screen.findByText("Is it food safe?")).toBeTruthy();
    expect(screen.getByText("No answer yet")).toBeTruthy();
    await user.type(screen.getByLabelText(/^Your answer/), "Yes, it is");
    await user.click(screen.getByRole("button", { name: "Send answer" }));
    await waitFor(() => expect(calls("answer_question")).toHaveLength(1));
    expect(calls("answer_question")[0]![1]).toEqual({
      p_question_id: "q1",
      p_body: "Yes, it is",
      p_answerer_type: "seller",
    });
    await user.click(screen.getByLabelText("Only questions without an answer"));
    await waitFor(() =>
      expect(
        calls("seller_questions").some(
          (c) => (c[1] as { p_unanswered_only: boolean }).p_unanswered_only === true,
        ),
      ).toBe(true),
    );
  });
});
