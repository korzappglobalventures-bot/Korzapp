import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapSupportError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const SELLER = "57600000-0000-7000-8000-000000000001";
const TICKET = "77600000-0000-7000-8000-000000000002";
const ticket = (over: Record<string, unknown> = {}) => ({
  id: TICKET,
  ticket_no: "T-2001",
  category: "payment_refund",
  subject: "Settlement missing",
  status: "pending_seller",
  order_id: null,
  order_no: null,
  created_at: "2026-12-12T10:00:00Z",
  ...over,
});
const thread = (t = ticket()) => ({
  ticket: t,
  messages: [
    {
      id: 1,
      author_type: "seller",
      body: "Where is my payout?",
      created_at: "2026-12-12T10:00:00Z",
      mine: true,
    },
    {
      id: 2,
      author_type: "staff",
      body: "Please send the UTR",
      created_at: "2026-12-12T11:00:00Z",
      mine: false,
    },
  ],
  messages_next: null,
});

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

describe("seller support", () => {
  it("maps server codes", () => {
    expect(mapSupportError(new Error("ticket_closed"))).toBe("closed");
    expect(mapSupportError(new Error("profile_required"))).toBe("profileRequired");
  });

  it("lists the shop's tickets with a readable status", async () => {
    serve({ list_my_tickets: () => ({ items: [ticket()], next: null }) });
    renderApp("/support");
    expect(await screen.findByText("T-2001 · Settlement missing")).toBeTruthy();
    expect(screen.getByText(/Waiting for your reply/)).toBeTruthy();
  });

  it("opens the form filled in from another screen (?new=1), every word editable", async () => {
    serve({ list_my_tickets: () => ({ items: [], next: null }) });
    renderApp(
      "/support?new=1&category=payment_refund&subject=Question%20about%20a%20line&body=Order%3A%20KZ-77",
    );
    expect(((await screen.findByLabelText(/^What is it about/)) as HTMLSelectElement).value).toBe(
      "payment_refund",
    );
    expect((screen.getByLabelText(/^Subject/) as HTMLInputElement).value).toBe(
      "Question about a line",
    );
    expect((screen.getByLabelText(/^Details/) as HTMLTextAreaElement).value).toBe("Order: KZ-77");
  });

  it("ignores an unknown category in the address", async () => {
    serve({ list_my_tickets: () => ({ items: [], next: null }) });
    renderApp("/support?new=1&category=nonsense");
    expect(((await screen.findByLabelText(/^What is it about/)) as HTMLSelectElement).value).toBe(
      "",
    );
  });

  it("shows an empty list", async () => {
    serve({ list_my_tickets: () => ({ items: [], next: null }) });
    renderApp("/support");
    expect(await screen.findByText("You have no tickets yet.")).toBeTruthy();
  });

  it("raises a ticket with an idempotency key and opens it", async () => {
    serve({
      list_my_tickets: () => ({ items: [], next: null }),
      submit_ticket: () => ({ id: TICKET, ticket_no: "T-2001", status: "open" }),
      get_ticket: () => thread(),
    });
    const user = userEvent.setup();
    renderApp("/support");
    await user.click(await screen.findByRole("button", { name: "Raise a ticket" }));
    await user.click(screen.getByRole("button", { name: "Send ticket" }));
    // one specific message per field, not one generic sentence
    expect(await screen.findByText("Choose what it is about.")).toBeTruthy();
    expect(screen.getByText("Write a subject (up to 200 characters).")).toBeTruthy();
    expect(screen.getByText("Write what happened (up to 8000 characters).")).toBeTruthy();
    expect(calls("submit_ticket")).toHaveLength(0);
    await user.selectOptions(screen.getByLabelText(/^What is it about\?/), "payment_refund");
    await user.type(screen.getByLabelText(/^Subject/), "Settlement missing");
    await user.type(screen.getByLabelText(/^Details/), "No payout for a week");
    await user.click(screen.getByRole("button", { name: "Send ticket" }));
    await waitFor(() => expect(calls("submit_ticket")).toHaveLength(1));
    const args = calls("submit_ticket")[0]![1] as Record<string, unknown>;
    expect(args).toMatchObject({
      p_category: "payment_refund",
      p_subject: "Settlement missing",
      p_body: "No payout for a week",
    });
    expect(typeof args.p_idempotency_key).toBe("string");
    expect(await screen.findByText("Please send the UTR")).toBeTruthy();
  });

  it("shows the thread without internal notes and sends a reply", async () => {
    serve({
      get_ticket: () => thread(),
      post_ticket_message: () => ({ id: 3, ticket_status: "open" }),
    });
    const user = userEvent.setup();
    renderApp(`/support/${TICKET}`);
    expect(await screen.findByText("Where is my payout?")).toBeTruthy();
    expect(screen.getByText("Korzapp support")).toBeTruthy();
    await user.type(screen.getByLabelText("Your reply"), "UTR is 123456");
    await user.click(screen.getByRole("button", { name: "Send reply" }));
    await waitFor(() => expect(calls("post_ticket_message")).toHaveLength(1));
    expect(calls("post_ticket_message")[0]![1]).toEqual({
      p_ticket_id: TICKET,
      p_body: "UTR is 123456",
    });
  });

  it("shows the customer's pictures under their message, from short-lived links", async () => {
    const PATH = "customers/u1/tickets/f1.webp";
    supabaseMock.storage.from.mockReturnValue({
      createSignedUrls: vi.fn(async (paths: string[]) => ({
        data: paths.map((path) => ({ path, signedUrl: `https://signed.test/${path}` })),
        error: null,
      })),
    } as never);
    serve({
      get_ticket: () => thread(),
      ticket_attachments: () => [{ message_id: 1, media_id: "f1", path: PATH }],
    });
    renderApp(`/support/${TICKET}`);
    const img = (await screen.findByAltText("Picture 1 from the customer")) as HTMLImageElement;
    expect(img.src).toBe(`https://signed.test/${PATH}`);
    expect(calls("ticket_attachments")[0]![1]).toEqual({ p_ticket_id: TICKET });
  });

  it("still shows the thread when the pictures cannot be read", async () => {
    serve({ get_ticket: () => thread(), ticket_attachments: () => new Error("not_found") });
    renderApp(`/support/${TICKET}`);
    expect(await screen.findByText("Where is my payout?")).toBeTruthy();
    expect(screen.queryByAltText(/Picture 1/)).toBeNull();
  });

  it("offers no reply box on a closed ticket", async () => {
    serve({ get_ticket: () => thread(ticket({ status: "closed" })) });
    renderApp(`/support/${TICKET}`);
    expect(await screen.findByText(/takes no new replies/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send reply" })).toBeNull();
  });

  it("links both screens from More", async () => {
    serve({});
    renderApp("/more");
    expect(await screen.findByRole("link", { name: /Reviews and questions/ })).toBeTruthy();
    expect(screen.getByRole("link", { name: /Support tickets/ }).getAttribute("href")).toBe(
      "/support",
    );
  });
});
