import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { getMessages } from "@korza/i18n";
import type { MyReview } from "./types";

// the server actions are not what these tests are about
vi.mock("./actions", () => ({
  editReview: vi.fn(),
  deleteReview: vi.fn(),
  reportReview: vi.fn(),
  submitReview: vi.fn(),
  askQuestion: vi.fn(),
  answerQuestion: vi.fn(),
  loadMoreReviews: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { MyReviews } from "./my-reviews";
import { ReportReview } from "./report-review";
import { ReportForm } from "./review-forms";

const base: MyReview = {
  id: "b7700000-0000-7000-8000-000000000011",
  orderItemId: "b7700000-0000-7000-8000-000000000021",
  status: "published",
  rating: 4,
  title: "Lovely",
  body: "Packed well",
  language: "en",
  version: 2,
  sellerReply: null,
  createdAt: "2026-12-01T10:00:00Z",
  authorRemoved: false,
  editable: true,
};

function render(locale: "en" | "hi", node: React.ReactElement): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale,
      messages: getMessages(locale, ["reviews"]),
      children: node,
    }),
  );
}

describe("MyReviews", () => {
  it("shows one block per review, each with its own edit and delete controls", () => {
    const html = render(
      "en",
      createElement(MyReviews, {
        locale: "en",
        reviews: [base, { ...base, id: "b7700000-0000-7000-8000-000000000012", title: "Second" }],
      }),
    );
    expect(html.match(/>Edit</g)?.length).toBe(2);
    expect(html.match(/>Delete</g)?.length).toBe(2);
    expect(html).toContain("Lovely");
    expect(html).toContain("Second");
  });
  it("says a pending review is not shown yet, and a deleted one is gone with no controls", () => {
    const pending = render(
      "en",
      createElement(MyReviews, { locale: "en", reviews: [{ ...base, status: "pending" }] }),
    );
    expect(pending).toContain("Waiting to be checked");
    const deleted = render(
      "en",
      createElement(MyReviews, {
        locale: "en",
        reviews: [{ ...base, status: "removed", authorRemoved: true, title: null, body: null }],
      }),
    );
    expect(deleted).toContain("You deleted this review.");
    expect(deleted).not.toContain(">Edit<");
    expect(deleted).not.toContain(">Delete<");
  });
  it("closed edit window: no Edit button, a plain reason, Delete stays", () => {
    const html = render(
      "en",
      createElement(MyReviews, { locale: "en", reviews: [{ ...base, editable: false }] }),
    );
    expect(html).not.toContain(">Edit<");
    expect(html).toContain("The time to change this review has ended");
    expect(html).toContain(">Delete<");
  });
  it("renders nothing when the customer has no review of the product", () => {
    expect(render("en", createElement(MyReviews, { locale: "en", reviews: [] }))).toBe("");
  });
  it("is available in Hindi", () => {
    const html = render("hi", createElement(MyReviews, { locale: "hi", reviews: [base] }));
    expect(html).toContain("बदलें");
    expect(html).toContain("हटाएँ");
  });
});

describe("ReportReview", () => {
  it("signed in: a closed disclosure whose form is not loaded until it opens", () => {
    const html = render(
      "en",
      createElement(ReportReview, { reviewId: base.id, signedIn: true, loginHref: "/login" }),
    );
    expect(html).toContain("<details");
    expect(html).toContain("Report this review");
    expect(html).not.toContain("<form");
  });
  it("the form: the fixed reasons, a note up to 300 characters and no way to skip the reason", () => {
    const html = render(
      "en",
      createElement(ReportForm, { reviewId: base.id, loginHref: "/login" }),
    );
    for (const r of [
      "Looks fake or paid",
      "Abusive or offensive",
      "Not about this product",
      "Shares personal details",
      "Spam or advertising",
      "Something else",
    ]) {
      expect(html).toContain(r);
    }
    expect(html).toContain('maxLength="300"');
    expect(html).toContain("required");
  });
  it("signed out: a sign-in link instead of the form", () => {
    const html = render(
      "en",
      createElement(ReportReview, {
        reviewId: base.id,
        signedIn: false,
        loginHref: "/en/login?next=x",
      }),
    );
    expect(html).toContain("Sign in to report a review.");
    expect(html).toContain('href="/en/login?next=x"');
    expect(html).not.toContain("<form");
  });
});
