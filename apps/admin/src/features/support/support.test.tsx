import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapSupportError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const TICKET = "77600000-0000-7000-8000-000000000001";
const ticket = (over: Record<string, unknown> = {}) => ({
  id: TICKET,
  ticket_no: "T-1001",
  category: "delivery",
  subject: "Parcel never came",
  status: "open",
  order_id: null,
  order_no: null,
  created_at: "2026-12-12T10:00:00Z",
  requester_id: "u-9",
  requester_type: "customer",
  seller_id: null,
  priority: "normal",
  assigned_to: null,
  channel: "web",
  first_response_due_at: null,
  first_response_status: null,
  resolve_due_at: null,
  resolve_status: null,
  rank: 2,
  ...over,
});
const thread = (t = ticket(), messages: unknown[] = []) => ({
  ticket: t,
  messages: messages.length
    ? messages
    : [
        {
          id: 1,
          author_type: "customer",
          body: "Where is my parcel?",
          created_at: "2026-12-12T10:00:00Z",
          mine: false,
          author_id: "u-9",
          is_internal: false,
        },
        {
          id: 2,
          author_type: "staff",
          body: "Checking with the courier",
          created_at: "2026-12-12T11:00:00Z",
          mine: true,
          author_id: "user-1",
          is_internal: true,
        },
      ],
  messages_next: null,
});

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

describe("support error mapping", () => {
  it("maps server codes", () => {
    expect(mapSupportError(new Error("ticket_closed"))).toBe("closed");
    expect(mapSupportError(new Error("not_assignee"))).toBe("notAssignee");
    expect(mapSupportError(new Error("invalid_transition"))).toBe("transition");
    expect(mapSupportError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("admin support queue", () => {
  it("lists tickets and asks the server for the chosen scope and status", async () => {
    serve({
      support_queue: () => ({
        items: [
          ticket(),
          ticket({ id: "t2", ticket_no: "T-1002", priority: "urgent", requester_type: "seller" }),
        ],
        next: null,
      }),
    });
    const user = userEvent.setup();
    renderApp("/support");
    // A table with one row per ticket (operations-6) plus the phone cards; priority is a chip, never a code.
    const table = await screen.findByRole("table", { name: "Support tickets" });
    expect(within(table).getByText("T-1001 · Parcel never came")).toBeTruthy();
    expect(within(table).getByText("T-1002 · Parcel never came")).toBeTruthy();
    expect(within(table).getByText("Urgent")).toBeTruthy();
    expect(within(table).getAllByText("Delivery").length).toBe(2);
    await user.selectOptions(screen.getByLabelText("Show"), "mine");
    await user.selectOptions(screen.getByLabelText("Status"), "resolved");
    await waitFor(() =>
      expect(
        calls("support_queue").some(
          (c) =>
            (c[1] as Record<string, unknown>).p_scope === "mine" &&
            (c[1] as Record<string, unknown>).p_status === "resolved",
        ),
      ).toBe(true),
    );
  });

  it("asks for the newest ticket first by default and can switch to urgent first", async () => {
    serve({ support_queue: () => ({ items: [ticket()], next: null }) });
    const user = userEvent.setup();
    renderApp("/support");
    await screen.findByRole("table", { name: "Support tickets" });
    expect(calls("support_queue")[0]?.[1]).toMatchObject({ p_sort: "newest" });
    const sort = screen.getByLabelText("Order") as HTMLSelectElement;
    expect(sort.value).toBe("newest");
    await user.selectOptions(sort, "priority");
    await waitFor(() =>
      expect(calls("support_queue").at(-1)?.[1]).toMatchObject({ p_sort: "priority" }),
    );
    await user.selectOptions(screen.getByLabelText("Order"), "newest");
    await waitFor(() =>
      expect(calls("support_queue").at(-1)?.[1]).toMatchObject({ p_sort: "newest" }),
    );
  });

  it("ignores an unknown sort in the address", async () => {
    const { parseSupportSearch } = await import("./filters");
    expect(parseSupportSearch({ sort: "priority" })).toEqual({ sort: "priority" });
    expect(parseSupportSearch({ sort: "newest" })).toEqual({});
    expect(parseSupportSearch({ sort: "oldest; drop" })).toEqual({});
  });

  it("lists the shops with tickets, names the shop on a row and asks for the chosen shop", async () => {
    const SELLER = "51000000-0000-7000-8000-00000000000a";
    serve({
      support_queue: () => ({
        items: [ticket({ seller_name: "Rangoli Home Studio", order_no: "KZ-1" })],
        next: null,
      }),
      support_seller_options: () => [
        { seller_id: SELLER, display_name: "Rangoli Home Studio" },
        { seller_id: "51000000-0000-7000-8000-00000000000b", display_name: "Annapurna Pantry" },
      ],
    });
    const user = userEvent.setup();
    renderApp("/support");
    expect((await screen.findAllByText(/Seller: Rangoli Home Studio/)).length).toBeGreaterThan(0);
    await screen.findByRole("option", { name: "Annapurna Pantry" });
    expect(calls("support_queue")[0]?.[1]).toMatchObject({ p_seller_id: null });
    await user.selectOptions(screen.getByLabelText("Seller"), SELLER);
    await waitFor(() =>
      expect(calls("support_queue").at(-1)?.[1]).toMatchObject({ p_seller_id: SELLER }),
    );
    await user.selectOptions(screen.getByLabelText("Seller"), "");
    await waitFor(() =>
      expect(calls("support_queue").at(-1)?.[1]).toMatchObject({ p_seller_id: null }),
    );
  });

  it("shows an empty message, and a filtered one with Clear filters", async () => {
    serve({ support_queue: () => ({ items: [], next: null }) });
    const { router } = renderApp("/support");
    expect(await screen.findByText("No open tickets.")).toBeTruthy();
    await userEvent.setup().selectOptions(screen.getByLabelText("Show"), "mine");
    expect(await screen.findByText("No tickets match.")).toBeTruthy();
    await userEvent.setup().click(screen.getByRole("link", { name: "Clear filters" }));
    await waitFor(() => expect(router.state.location.search).toEqual({}));
  });

  it("keeps the filters in the address, so back and reload restore them (operations-7)", async () => {
    serve({ support_queue: () => ({ items: [ticket()], next: null }) });
    const user = userEvent.setup();
    const { router } = renderApp("/support?status=pending_seller&scope=mine");
    expect(await screen.findByLabelText("Status")).toHaveProperty("value", "pending_seller");
    expect(screen.getByLabelText("Show")).toHaveProperty("value", "mine");
    expect(calls("support_queue")[0]![1]).toMatchObject({
      p_status: "pending_seller",
      p_scope: "mine",
    });
    await user.click((await screen.findAllByRole("link", { name: /Open ticket T-1001/ }))[0]!);
    await waitFor(() => expect(router.state.location.pathname).toBe(`/support/${TICKET}`));
  });

  it("names an unknown category in words, never as a code (operations-12)", async () => {
    serve({ support_queue: () => ({ items: [ticket({ category: "made_up_code" })], next: null }) });
    renderApp("/support");
    const table = await screen.findByRole("table", { name: "Support tickets" });
    expect(within(table).getByText("Other")).toBeTruthy();
    expect(screen.queryByText(/made_up_code/)).toBeNull();
  });

  it("shows a no-access message when the server refuses", async () => {
    serve({ support_queue: () => new Error("forbidden") });
    renderApp("/support");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
});

describe("admin ticket thread", () => {
  it("shows an internal note marked as such", async () => {
    serve({ get_ticket: () => thread(), support_queue: () => ({ items: [], next: null }) });
    renderApp(`/support/${TICKET}`);
    expect(await screen.findByText("Where is my parcel?")).toBeTruthy();
    expect(screen.getByText("Checking with the courier")).toBeTruthy();
    expect(screen.getAllByText("Internal note").length).toBeGreaterThan(0);
    // The ticket itself is the page's one h1 (operations-19), with a way back to the queue above it.
    expect(
      screen.getByRole("heading", { level: 1, name: "T-1001 · Parcel never came" }),
    ).toBeTruthy();
    expect(document.querySelectorAll("h1")).toHaveLength(1);
    expect(screen.getByRole("link", { name: "All tickets" }).getAttribute("href")).toBe("/support");
  });

  it("shows the customer's pictures under their message, from short-lived links", async () => {
    const PATH = "customers/u-9/tickets/f1.webp";
    supabaseMock.storage.from.mockReturnValue({
      createSignedUrls: vi.fn(async (paths: string[]) => ({
        data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}` })),
        error: null,
      })),
    } as never);
    serve({
      get_ticket: () => thread(),
      ticket_attachments: () => [{ message_id: 1, media_id: "f1", path: PATH }],
      support_queue: () => ({ items: [], next: null }),
    });
    renderApp(`/support/${TICKET}`);
    const img = (await screen.findByAltText("Picture 1 from the customer")) as HTMLImageElement;
    expect(img.src).toBe(`https://signed.test/${PATH}`);
    expect(calls("ticket_attachments")[0]![1]).toEqual({ p_ticket_id: TICKET });
  });

  it("sends a public reply, and an internal note when the toggle is on", async () => {
    serve({
      get_ticket: () => thread(),
      post_ticket_message: () => ({ id: 3, ticket_status: "pending_customer" }),
    });
    const user = userEvent.setup();
    renderApp(`/support/${TICKET}`);
    await screen.findByText("Where is my parcel?");
    await user.type(screen.getByLabelText("Reply to the requester"), "On its way");
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(calls("post_ticket_message")).toHaveLength(1));
    expect(calls("post_ticket_message")[0]![1]).toEqual({
      p_ticket_id: TICKET,
      p_body: "On its way",
      p_is_internal: false,
    });
    await user.click(screen.getByLabelText("Internal note"));
    await user.type(
      screen.getByLabelText("Internal note (the requester cannot see it)"),
      "Courier confirmed",
    );
    await user.click(screen.getByRole("button", { name: "Add note" }));
    await waitFor(() => expect(calls("post_ticket_message")).toHaveLength(2));
    expect((calls("post_ticket_message")[1]![1] as Record<string, unknown>).p_is_internal).toBe(
      true,
    );
  });

  it("assigns to the signed-in agent and unassigns with null", async () => {
    let assigned: string | null = null;
    serve({
      get_ticket: () => thread(ticket({ assigned_to: assigned })),
      assign_ticket: (a) => {
        assigned = a.p_assignee as string | null;
        return { id: TICKET, assigned_to: assigned };
      },
    });
    const user = userEvent.setup();
    renderApp(`/support/${TICKET}`);
    await user.click(await screen.findByRole("button", { name: "Assign to me" }));
    await waitFor(() => expect(calls("assign_ticket")).toHaveLength(1));
    expect(calls("assign_ticket")[0]![1]).toEqual({ p_ticket_id: TICKET, p_assignee: "user-1" });
    await user.click(await screen.findByRole("button", { name: "Unassign" }));
    await waitFor(() => expect(calls("assign_ticket")).toHaveLength(2));
    expect(calls("assign_ticket")[1]![1]).toEqual({ p_ticket_id: TICKET, p_assignee: null });
  });

  it("changes status and priority, and explains a refused move", async () => {
    serve({
      get_ticket: () => thread(),
      set_ticket_status: () => new Error("invalid_transition"),
      set_ticket_priority: () => ({ id: TICKET, priority: "high" }),
    });
    const user = userEvent.setup();
    renderApp(`/support/${TICKET}`);
    await screen.findByText("Where is my parcel?");
    await user.selectOptions(screen.getByLabelText("Priority"), "high");
    await waitFor(() => expect(calls("set_ticket_priority")).toHaveLength(1));
    expect(calls("set_ticket_priority")[0]![1]).toEqual({
      p_ticket_id: TICKET,
      p_priority: "high",
    });
    expect(await screen.findByText("Priority saved.")).toBeTruthy();
    // Closing ends the conversation, so it is confirmed first (operations-11).
    await user.selectOptions(screen.getByLabelText("Status"), "closed");
    const dialog = await screen.findByRole("alertdialog", { name: "Close this ticket?" });
    expect(calls("set_ticket_status")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Close ticket" }));
    expect(
      await screen.findByText("A ticket cannot move to that status from where it is now."),
    ).toBeTruthy();
    expect(calls("set_ticket_status")[0]![1]).toEqual({ p_ticket_id: TICKET, p_status: "closed" });
  });

  it("hides the reply box on a resolved ticket", async () => {
    serve({ get_ticket: () => thread(ticket({ status: "resolved" })) });
    renderApp(`/support/${TICKET}`);
    expect(await screen.findByText(/takes no new messages/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send reply" })).toBeNull();
  });

  it("assigns to a named colleague from the picker, with a fallback for a missing name", async () => {
    let assigned: string | null = null;
    serve({
      get_ticket: () => thread(ticket({ assigned_to: assigned })),
      support_staff: () => [
        { id: "user-1", name: "Asha Rao" },
        { id: "aaaa0000-0000-7000-8000-000000009f3c", name: "Dev Kumar" },
        { id: "bbbb0000-0000-7000-8000-00000000a1b2", name: null },
      ],
      assign_ticket: (a) => {
        assigned = a.p_assignee as string | null;
        return { id: TICKET, assigned_to: assigned };
      },
    });
    const user = userEvent.setup();
    renderApp(`/support/${TICKET}`);
    // The picker is drawn at once and filled when the staff list arrives.
    const picker = await screen.findByLabelText("Assign to");
    expect(await screen.findByRole("option", { name: "Dev Kumar" })).toBeTruthy();
    await waitFor(() => expect((picker as HTMLSelectElement).disabled).toBe(false));
    expect(screen.getByRole("option", { name: "Staff · …a1b2" })).toBeTruthy();
    await user.selectOptions(picker, "aaaa0000-0000-7000-8000-000000009f3c");
    await waitFor(() => expect(calls("assign_ticket")).toHaveLength(1));
    expect(calls("assign_ticket")[0]![1]).toEqual({
      p_ticket_id: TICKET,
      p_assignee: "aaaa0000-0000-7000-8000-000000009f3c",
    });
    expect(await screen.findByText("Assigned to Dev Kumar")).toBeTruthy();
    await user.selectOptions(screen.getByLabelText("Assign to"), "");
    await waitFor(() => expect(calls("assign_ticket")).toHaveLength(2));
    expect(calls("assign_ticket")[1]![1]).toEqual({ p_ticket_id: TICKET, p_assignee: null });
  });

  it("keeps assign-to-me working when the staff list cannot load", async () => {
    serve({
      get_ticket: () => thread(),
      support_staff: () => new Error("forbidden"),
      assign_ticket: () => ({ id: TICKET, assigned_to: "user-1" }),
    });
    const user = userEvent.setup();
    renderApp(`/support/${TICKET}`);
    await user.click(await screen.findByRole("button", { name: "Assign to me" }));
    expect(screen.queryByLabelText("Assign to")).toBeNull();
    await waitFor(() => expect(calls("assign_ticket")).toHaveLength(1));
  });
});
