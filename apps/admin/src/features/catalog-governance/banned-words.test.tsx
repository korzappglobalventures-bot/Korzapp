import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

let items: {
  id: string;
  word: string;
  note: string | null;
  created_at: string;
  by_you: boolean;
}[] = [];
let addError: string | null = null;
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  items = [];
  addError = null;
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_categories_list")
      return { data: { categories: [], licence_codes: [], truncated: false }, error: null };
    if (name === "admin_banned_keywords_list") return { data: { items, limit: 500 }, error: null };
    if (name === "admin_banned_keyword_add") {
      if (addError) return { data: null, error: { message: addError } };
      items = [
        ...items,
        {
          id: "k1",
          word: (args as { p_word: string }).p_word,
          note: null,
          created_at: "2026-12-11T01:00:00Z",
          by_you: true,
        },
      ];
      return { data: items[0], error: null };
    }
    if (name === "admin_banned_keyword_remove") {
      items = [];
      return { data: { removed: true }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
});

describe("banned words tab", () => {
  it("says nothing is flagged until a word is added, then adds one", async () => {
    const user = userEvent.setup();
    renderApp("/catalog-governance?tab=banned");
    expect(await screen.findByText("No banned words yet")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Add word" }));
    expect(await screen.findByText("Type at least 2 characters.")).toBeTruthy();
    expect(calls("admin_banned_keyword_add")).toHaveLength(0);
    await user.type(screen.getByLabelText(/Word or phrase/), "gucci");
    await user.click(screen.getByRole("button", { name: "Add word" }));
    await waitFor(() => expect(calls("admin_banned_keyword_add")).toHaveLength(1));
    expect(calls("admin_banned_keyword_add")[0]![1]).toEqual({ p_word: "gucci", p_note: null });
    expect(await screen.findByText("gucci")).toBeTruthy();
  });

  it("shows a duplicate in words", async () => {
    addError = "keyword_exists";
    const user = userEvent.setup();
    renderApp("/catalog-governance?tab=banned");
    await user.type(await screen.findByLabelText(/Word or phrase/), "gucci");
    await user.click(screen.getByRole("button", { name: "Add word" }));
    expect(await screen.findByText("This word is already on the list.")).toBeTruthy();
  });

  it("removes a word with a reason", async () => {
    items = [
      { id: "k1", word: "gucci", note: "brand", created_at: "2026-12-11T01:00:00Z", by_you: false },
    ];
    const user = userEvent.setup();
    renderApp("/catalog-governance?tab=banned");
    await user.click(await screen.findByRole("button", { name: "Remove" }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    expect(calls("admin_banned_keyword_remove")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Reason/), "Brand is now allowed");
    await user.click(within(dialog).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls("admin_banned_keyword_remove")).toHaveLength(1));
    expect(calls("admin_banned_keyword_remove")[0]![1]).toEqual({
      p_id: "k1",
      p_reason: "Brand is now allowed",
    });
  });
});
