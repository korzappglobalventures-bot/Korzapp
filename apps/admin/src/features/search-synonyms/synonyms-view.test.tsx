import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import {
  fakeSession,
  resetSupabaseMock,
  setPermissions,
  setSession,
  supabaseMock,
} from "../../test/supabase-mock";
import { checkForm, mapSynonymError, parseEquivalents } from "./model";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const row = (over: Record<string, unknown> = {}) => ({
  id: 1,
  term: "kulhad",
  equivalents: ["clay cup", "matka cup"],
  locale: "hi",
  term_key: "kulhad",
  equivalent_keys: ["klay kup"],
  source: "seed",
  reviewed: false,
  version: 1,
  updated_at: "2026-12-16T10:00:00Z",
  ...over,
});

let saveError: { message: string; details?: string } | null = null;
let rows: ReturnType<typeof row>[] = [];
function serve() {
  saveError = null;
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "admin_synonyms_list")
      return { data: { items: rows, total: rows.length, next: null }, error: null };
    if (name === "admin_synonym_save")
      return saveError
        ? { data: null, error: saveError }
        : { data: row({ version: 2 }), error: null };
    if (name === "admin_synonym_restore")
      return { data: row({ id: 8, term: "lota" }), error: null };
    if (name === "admin_synonym_delete") return { data: { id: 1, deleted: true }, error: null };
    if (name === "admin_synonym_set_reviewed")
      return { data: row({ reviewed: true }), error: null };
    if (name === "admin_synonym_preview")
      return {
        data: {
          term: "kulhad",
          equivalents: ["clay cup"],
          words: [
            { word: "kulhad", key: "kulhad", products: 4 },
            { word: "clay cup", key: "klay kup", products: 0 },
          ],
          warnings: [{ code: "same_key_row", id: 9, term: "kulhar" }],
          live_products: 120,
        },
        error: null,
      };
    if (name === "admin_search_explain")
      return {
        data: {
          key: "kulhad",
          expanded: "((kulhad:*) | (klay & kup))",
          literal: "(kulhad:*)",
          items: [{ product_id: "p1", title: "Terracotta Kulhad Set", category: "Kitchen" }],
          has_more: false,
        },
        error: null,
      };
    if (name === "admin_synonym_history")
      return {
        data: {
          items: [
            {
              id: 5,
              at: "2026-12-16T11:00:00Z",
              action: "search.synonym.delete",
              synonym_id: "3",
              reason: "wrong word",
              before: { term: "lota", equivalents: ["pot"], locale: "hi", reviewed: false },
              after: null,
              by_me: true,
              restorable: true,
              current_version: null,
            },
            {
              id: 4,
              at: "2026-12-16T10:30:00Z",
              action: "search.synonym.create",
              synonym_id: "3",
              reason: "first words",
              before: null,
              after: { term: "lota", equivalents: ["pot"], locale: "hi", reviewed: false },
              by_me: false,
              restorable: false,
              current_version: 1,
            },
          ],
          next_after: null,
        },
        error: null,
      };
    return { data: null, error: null };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  setPermissions(["orders.view"]);
  rows = [row(), row({ id: 2, term: "chai", equivalents: ["tea"], reviewed: true, version: 3 })];
  serve();
});

const TITLE = "Search synonyms";

describe("model", () => {
  it("splits typed words on lines, commas, semicolons and bars", () => {
    expect(parseEquivalents("a b\n c ,d;e | f,, \n")).toEqual(["a b", "c", "d", "e", "f"]);
    expect(parseEquivalents("   ")).toEqual([]);
  });
  it("checks the same limits as the server", () => {
    expect(checkForm("", ["x"])).toBe("termEmpty");
    expect(checkForm("a b c d", ["x"])).toBe("termWords");
    expect(checkForm("a".repeat(61), ["x"])).toBe("termLong");
    expect(checkForm("a", [])).toBe("noEquivalents");
    expect(
      checkForm(
        "a",
        Array.from({ length: 21 }, (_, i) => `w${i}`),
      ),
    ).toBe("tooMany");
    expect(checkForm("a", ["b".repeat(61)])).toBe("wordLong");
    expect(checkForm(" a  b ", ["x"])).toBe("ok");
  });
  it("maps server codes", () => {
    expect(mapSynonymError(new Error("duplicate_term"))).toBe("duplicate");
    expect(mapSynonymError(new Error("version_conflict"))).toBe("stale");
    expect(mapSynonymError(new Error("forbidden"))).toBe("forbidden");
    expect(mapSynonymError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("SynonymsView", () => {
  it("lists the entries with their language and check state", async () => {
    renderApp("/search-synonyms");
    await screen.findByRole("heading", { name: TITLE });
    const kulhad = await screen.findByRole("listitem", { name: "kulhad" });
    expect(within(kulhad).getByText("clay cup · matka cup")).toBeTruthy();
    expect(within(kulhad).getByText("Not checked yet")).toBeTruthy();
    expect(
      within(screen.getByRole("listitem", { name: "chai" })).getByText("Checked"),
    ).toBeTruthy();
    expect(await screen.findByText("2 synonyms")).toBeTruthy();
  });

  it("passes the filters to the server", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    await screen.findByRole("listitem", { name: "kulhad" });
    await user.selectOptions(screen.getByLabelText("Checked"), "unreviewed");
    await waitFor(() =>
      expect(
        calls("admin_synonyms_list").some(
          (c) => (c[1] as { p_review: string }).p_review === "unreviewed",
        ),
      ).toBe(true),
    );
    await user.type(screen.getByLabelText("Search the list"), "cup");
    await waitFor(() =>
      expect(
        calls("admin_synonyms_list").some((c) => (c[1] as { p_query: string }).p_query === "cup"),
      ).toBe(true),
    );
  });

  it("does not send an entry with no matching words", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    await user.click(await screen.findByRole("button", { name: "Add a synonym" }));
    await user.type(screen.getByLabelText(/^Word/), "lota");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Add at least one matching word.")).toBeTruthy();
    expect(calls("admin_synonym_save")).toHaveLength(0);
  });

  it("adds an entry with the words split and cleaned", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    await user.click(await screen.findByRole("button", { name: "Add a synonym" }));
    await user.type(screen.getByLabelText(/^Word/), "lota");
    await user.type(screen.getByLabelText(/^Same as/), "brass pot, water pot{enter}jug");
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("admin_synonym_save")).toHaveLength(1));
    expect(calls("admin_synonym_save")[0]![1]).toMatchObject({
      p_id: null,
      p_expected_version: null,
      p_term: "lota",
      p_equivalents: ["brass pot", "water pot", "jug"],
      p_locale: "hi",
      p_reviewed: false,
    });
  });

  it("edits with the version it read, and can tick the check box", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    const item = await screen.findByRole("listitem", { name: "kulhad" });
    await user.click(within(item).getByRole("button", { name: "Edit" }));
    await user.click(screen.getByLabelText(/I read this language/));
    await user.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(calls("admin_synonym_save")).toHaveLength(1));
    expect(calls("admin_synonym_save")[0]![1]).toMatchObject({
      p_id: 1,
      p_expected_version: 1,
      p_term: "kulhad",
      p_equivalents: ["clay cup", "matka cup"],
      p_reviewed: true,
    });
  });

  it("says plainly when another entry already holds the word", async () => {
    saveError = { message: "duplicate_term", details: "9" };
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    const item = await screen.findByRole("listitem", { name: "kulhad" });
    await user.click(within(item).getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText(/Another entry already covers this word/)).toBeTruthy();
  });

  it("shows how many products each word matches and a same-key warning", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    const item = await screen.findByRole("listitem", { name: "kulhad" });
    await user.click(within(item).getByRole("button", { name: "Edit" }));
    await user.click(screen.getByRole("button", { name: "Check the words" }));
    expect(await screen.findByText(/How many of the 120 live products/)).toBeTruthy();
    expect(screen.getByText(/4 products/)).toBeTruthy();
    expect(screen.getByText(/Another entry \(kulhar\) already covers this word/)).toBeTruthy();
  });

  it("ticks an entry as checked without opening it", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    const item = await screen.findByRole("listitem", { name: "kulhad" });
    await user.click(within(item).getByRole("button", { name: "Mark as checked" }));
    await waitFor(() => expect(calls("admin_synonym_set_reviewed")).toHaveLength(1));
    expect(calls("admin_synonym_set_reviewed")[0]![1]).toEqual({ p_id: 1, p_reviewed: true });
  });

  it("will not delete without a reason", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    const item = await screen.findByRole("listitem", { name: "kulhad" });
    await user.click(within(item).getByRole("button", { name: "Delete" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete word" }));
    expect(within(dialog).getByText("Say why.")).toBeTruthy();
    expect(calls("admin_synonym_delete")).toHaveLength(0);
    await user.type(within(dialog).getByLabelText(/Why is it deleted/), "wrong word");
    await user.click(within(dialog).getByRole("button", { name: "Delete word" }));
    await waitFor(() => expect(calls("admin_synonym_delete")).toHaveLength(1));
    expect(calls("admin_synonym_delete")[0]![1]).toEqual({
      p_id: 1,
      p_expected_version: 1,
      p_reason: "wrong word",
    });
  });

  it("shows how the engine reads a search", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    await user.type(await screen.findByLabelText("A search"), "kulhad");
    await user.click(screen.getByRole("button", { name: "Try" }));
    expect(await screen.findByText("Terracotta Kulhad Set")).toBeTruthy();
    expect(screen.getByText("((kulhad:*) | (klay & kup))")).toBeTruthy();
    expect(calls("admin_search_explain")[0]![1]).toEqual({ p_query: "kulhad" });
  });

  it("shows the recent changes, by you or a colleague, never a staff id", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    await user.click(await screen.findByRole("button", { name: "Show" }));
    const list = await screen.findByText("wrong word");
    expect(list.closest("li")!.textContent).toContain("Deleted");
    expect(list.closest("li")!.textContent).toContain("lota");
    expect(list.closest("li")!.textContent).toContain("you");
  });

  it("explains a refusal", async () => {
    supabaseMock.rpc.mockImplementation(async (name) => {
      if (name === "holds_permission") return { data: true, error: null };
      return { data: null, error: { message: "forbidden" } };
    });
    renderApp("/search-synonyms");
    expect(
      (await screen.findAllByText("You do not have access to this desk")).length,
    ).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("restores a deleted word from the history with a reason, and offers it only where allowed", async () => {
    const user = userEvent.setup();
    renderApp("/search-synonyms");
    await user.click(await screen.findByRole("button", { name: "Show" }));
    await screen.findByText("wrong word");
    expect(screen.getAllByRole("button", { name: "Restore these words" })).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Restore these words" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Restore" }));
    expect(calls("admin_synonym_restore")).toHaveLength(0);
    expect(within(dialog).getByText("Write a reason.")).toBeTruthy();
    await user.type(within(dialog).getByLabelText(/Why are you restoring it/), "it was needed");
    await user.click(within(dialog).getByRole("button", { name: "Restore" }));
    await waitFor(() => expect(calls("admin_synonym_restore")).toHaveLength(1));
    expect(calls("admin_synonym_restore")[0]![1]).toEqual({
      p_history_id: 5,
      p_expected_version: null,
      p_reason: "it was needed",
    });
  });
});
