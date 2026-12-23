import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const KEYS = ["terms", "privacy", "returns", "shipping", "seller_agreement", "grievance"];
const summary = (over: Record<string, Record<string, unknown>> = {}) =>
  KEYS.flatMap((k) =>
    ["en", "hi"].map((l) => ({
      page_key: k,
      locale: l,
      published: null,
      draft: null,
      ...(over[`${k}:${l}`] ?? {}),
    })),
  );
const detail = (over: Record<string, unknown> = {}) => ({
  page_key: "terms",
  locale: "en",
  published: null,
  draft: null,
  history: [],
  ...over,
});
const faq = (over: Record<string, unknown> = {}) => ({
  id: "f1",
  position: 0,
  status: "draft",
  question_en: "How do I pay?",
  answer_en: "Cash on delivery.",
  question_hi: null,
  answer_hi: null,
  version: 1,
  updated_at: "2026-12-16T10:00:00Z",
  updated_by: "Staff",
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
function serve(handlers: Record<string, Handler> = {}) {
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

describe("content: pages", () => {
  it("lists the six pages in two languages with what is published", async () => {
    serve({
      page_list: () =>
        summary({
          "terms:en": {
            published: {
              version: 2,
              title: "Terms",
              published_at: "2026-12-15T10:00:00Z",
              published_by: "A",
            },
          },
        }),
    });
    renderApp("/content");
    expect(await screen.findByText("Terms of use")).toBeTruthy();
    expect(screen.getByText(/^Version 2,/)).toBeTruthy();
    expect(screen.getAllByRole("button", { name: /^Open/ })).toHaveLength(12);
  });

  it("writes a first draft and saves it with no revision", async () => {
    const user = userEvent.setup();
    serve({
      page_list: () => summary(),
      page_get: () => detail(),
      page_save_draft: () => ({ version: 1, rev: 1 }),
    });
    renderApp("/content");
    await user.click(await screen.findByRole("button", { name: /^Open Terms of use in English/ }));
    await user.type(await screen.findByLabelText(/^Title/), "Terms of use");
    await user.type(screen.getByLabelText(/^Text/), "First paragraph");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(calls("page_save_draft")).toHaveLength(1));
    expect(calls("page_save_draft")[0]![1]).toEqual({
      p_key: "terms",
      p_locale: "en",
      p_title: "Terms of use",
      p_body: "First paragraph",
      p_expected_rev: null,
    });
  });

  it("will not let the last editor publish, and asks before publishing someone else's draft", async () => {
    const user = userEvent.setup();
    const draft = (mine: boolean) => ({
      version: 2,
      rev: 3,
      title: "Terms",
      body: "Body",
      updated_at: "2026-12-16T10:00:00Z",
      edited_by: "Writer",
      mine,
    });
    serve({ page_list: () => summary(), page_get: () => detail({ draft: draft(true) }) });
    renderApp("/content");
    await user.click(await screen.findByRole("button", { name: /^Open Terms of use in English/ }));
    expect(
      (await screen.findByRole("button", { name: "Publish" })) as HTMLButtonElement,
    ).toHaveProperty("disabled", true);
    expect(screen.getByText(/You cannot publish a draft you edited last/)).toBeTruthy();
  });

  it("publishes another person's draft after a confirmation", async () => {
    const user = userEvent.setup();
    serve({
      page_list: () => summary(),
      page_get: () =>
        detail({
          draft: {
            version: 2,
            rev: 3,
            title: "Terms",
            body: "Body",
            updated_at: "2026-12-16T10:00:00Z",
            edited_by: "Writer",
            mine: false,
          },
        }),
      page_publish: () => ({ status: "published" }),
    });
    renderApp("/content");
    await user.click(await screen.findByRole("button", { name: /^Open Terms of use in English/ }));
    await user.click(await screen.findByRole("button", { name: "Publish" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(calls("page_publish")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Publish text" }));
    await waitFor(() => expect(calls("page_publish")).toHaveLength(1));
    expect(calls("page_publish")[0]![1]).toEqual({
      p_key: "terms",
      p_locale: "en",
      p_draft_version: 2,
    });
  });

  it("explains a refused publish in words", async () => {
    const user = userEvent.setup();
    serve({
      page_list: () => summary(),
      page_get: () =>
        detail({
          draft: {
            version: 2,
            rev: 3,
            title: "T",
            body: "B",
            updated_at: "2026-12-16T10:00:00Z",
            edited_by: "W",
            mine: false,
          },
        }),
      page_publish: () => new Error("maker_checker"),
    });
    renderApp("/content");
    await user.click(await screen.findByRole("button", { name: /^Open Terms of use in English/ }));
    await user.click(await screen.findByRole("button", { name: "Publish" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Publish text" }),
    );
    expect(await screen.findByText(/A different person must publish it/)).toBeTruthy();
  });
});

describe("content: FAQs", () => {
  const open = async (user: ReturnType<typeof userEvent.setup>) => {
    renderApp("/content");
    await user.click(await screen.findByRole("tab", { name: "FAQs" }));
  };

  it("shows FAQs and publishes one with the version it loaded", async () => {
    const user = userEvent.setup();
    serve({
      faq_list: () => [faq()],
      faq_set_status: () => faq({ status: "published", version: 2 }),
    });
    await open(user);
    expect(await screen.findByText("How do I pay?")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(calls("faq_set_status")).toHaveLength(1));
    expect(calls("faq_set_status")[0]![1]).toEqual({
      p_id: "f1",
      p_status: "published",
      p_expected_version: 1,
    });
  });

  it("needs the English text, and Hindi both or neither", async () => {
    const user = userEvent.setup();
    serve({ faq_list: () => [], faq_save: () => faq() });
    await open(user);
    await user.click(await screen.findByRole("button", { name: "Add a FAQ" }));
    await user.click(screen.getByRole("button", { name: "Save FAQ" }));
    expect(await screen.findByText("Write the question and the answer in English.")).toBeTruthy();
    await user.type(screen.getByLabelText(/Question \(English\)/), "Q");
    await user.type(screen.getByLabelText(/Answer \(English\)/), "A");
    await user.type(screen.getByLabelText(/Question \(Hindi\)/), "प्रश्न");
    await user.click(screen.getByRole("button", { name: "Save FAQ" }));
    expect(await screen.findByText("Fill both Hindi fields, or leave both empty.")).toBeTruthy();
    expect(calls("faq_save")).toHaveLength(0);
  });

  it("adds a FAQ", async () => {
    const user = userEvent.setup();
    serve({ faq_list: () => [], faq_save: () => faq() });
    await open(user);
    await user.click(await screen.findByRole("button", { name: "Add a FAQ" }));
    await user.type(screen.getByLabelText(/Question \(English\)/), "How do I pay?");
    await user.type(screen.getByLabelText(/Answer \(English\)/), "Cash on delivery.");
    await user.click(screen.getByRole("button", { name: "Save FAQ" }));
    await waitFor(() => expect(calls("faq_save")).toHaveLength(1));
    expect(calls("faq_save")[0]![1]).toMatchObject({ p_id: null, p_expected_version: null });
  });

  it("deletes after a confirmation", async () => {
    const user = userEvent.setup();
    serve({ faq_list: () => [faq()], faq_delete: () => ({ deleted: true }) });
    await open(user);
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(calls("faq_delete")).toHaveLength(0);
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Delete FAQ" }),
    );
    await waitFor(() => expect(calls("faq_delete")).toHaveLength(1));
  });
});
