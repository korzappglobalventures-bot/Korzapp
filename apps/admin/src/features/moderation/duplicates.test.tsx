import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const A = "d2530000-0000-7000-8000-000000000001";
const B = "d2530000-0000-7000-8000-000000000002";
const group = {
  seller: { id: "s1", display_name: "Img One" },
  title: "clay pot",
  products: [
    {
      product_id: A,
      title: "Clay Pot",
      status: "published",
      version: 3,
      created_at: "2026-12-01T01:00:00Z",
    },
    {
      product_id: B,
      title: "clay pot!",
      status: "draft",
      version: 1,
      created_at: "2026-12-02T01:00:00Z",
    },
  ],
};
let groups: unknown[] = [];
let fail: string | null = null;
const calls = (n: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === n);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  groups = [group];
  fail = null;
  supabaseMock.rpc.mockImplementation(async (name) => {
    if (name === "holds_permission") return { data: true, error: null };
    if (name === "moderation_queue")
      return { data: { items: [], next: null, total: 0 }, error: null };
    if (name === "moderation_flags") return { data: { flags: [] }, error: null };
    if (name === "admin_duplicate_groups")
      return {
        data: { groups, total_groups: groups.length, truncated: false, recent: [] },
        error: null,
      };
    if (name === "admin_mark_duplicate") {
      if (fail) return { data: null, error: { message: fail } };
      return { data: { status: "archived" }, error: null };
    }
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
});

const open = async () => {
  const user = userEvent.setup();
  renderApp("/moderation");
  await user.click(await screen.findByRole("tab", { name: "Duplicates" }));
  return user;
};

describe("duplicates tab", () => {
  it("says so when no shop has duplicates", async () => {
    groups = [];
    await open();
    expect(await screen.findByText("No duplicates found")).toBeTruthy();
  });

  it("needs a reason, then archives the others and keeps the chosen one", async () => {
    const user = await open();
    expect(await screen.findByText("Img One")).toBeTruthy();
    const trigger = screen.getByRole("button", { name: "Archive the other as a duplicate" });
    await user.click(trigger);
    expect(await screen.findByText(/Write a reason of at least 5 characters/)).toBeTruthy();
    expect(calls("admin_mark_duplicate")).toHaveLength(0);
    await user.click(screen.getAllByRole("radio")[0]!);
    await user.type(
      screen.getByLabelText(/Reason \(the shop sees this\)/),
      "Same product listed twice",
    );
    await user.click(trigger);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive the other as a duplicate" }),
    );
    await waitFor(() => expect(calls("admin_mark_duplicate")).toHaveLength(1));
    expect(calls("admin_mark_duplicate")[0]![1]).toEqual({
      p_duplicate_id: B,
      p_kept_id: A,
      p_reason: "Same product listed twice",
      p_expected_version: 1,
    });
  });

  it("archives the first when the second is chosen to stay", async () => {
    const user = await open();
    await user.click((await screen.findAllByRole("radio"))[1]!);
    await user.type(
      screen.getByLabelText(/Reason \(the shop sees this\)/),
      "Same product listed twice",
    );
    await user.click(screen.getByRole("button", { name: "Archive the other as a duplicate" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive the other as a duplicate" }),
    );
    await waitFor(() => expect(calls("admin_mark_duplicate")).toHaveLength(1));
    expect(calls("admin_mark_duplicate")[0]![1]).toMatchObject({
      p_duplicate_id: A,
      p_kept_id: B,
      p_expected_version: 3,
    });
  });

  it("explains a refusal in words", async () => {
    fail = "maker_checker";
    const user = await open();
    await user.type(
      await screen.findByLabelText(/Reason \(the shop sees this\)/),
      "Same product listed twice",
    );
    await user.click(screen.getByRole("button", { name: "Archive the other as a duplicate" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(
      within(dialog).getByRole("button", { name: "Archive the other as a duplicate" }),
    );
    expect(
      await within(dialog).findByText("You cannot act on a shop you own or created."),
    ).toBeTruthy();
  });
});
