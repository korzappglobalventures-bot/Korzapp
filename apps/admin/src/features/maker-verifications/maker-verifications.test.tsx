import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";

import { pasteInto } from "../../test/paste-into";
vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));

const ID = "b5300000-0000-7000-8000-0000000000e1";

const item = (n: number, over: Record<string, unknown> = {}) => ({
  id: `b5300000-0000-7000-8000-0000000000e${n}`,
  seller_id: `b5300000-0000-7000-8000-0000000000a${n}`,
  shop: `Shop ${n}`,
  method: "sample_review",
  status: "pending",
  requested_at: `2026-12-1${n}T10:00:00Z`,
  photos: 2,
  has_location: true,
  has_video_link: false,
  badge_valid_to: null,
  version: 1,
  can_decide: true,
  ...over,
});

const detail = (over: Record<string, unknown> = {}) => ({
  id: ID,
  version: 1,
  status: "pending",
  method: "sample_review",
  note: "Block printing since 2010",
  reason: null,
  requested_at: "2026-12-11T10:00:00Z",
  decided_at: null,
  badge_valid_to: null,
  seller: { id: "s1", shop: "Rangoli Home Studio", slug: "rangoli", status: "approved" },
  photos: 2,
  location: { lat: 26.9124, lng: 75.7873, accuracy_m: 12.4 },
  video_link: { url: "https://videos.example.test/making?id=1", host: "videos.example.test" },
  can_decide: true,
  can_revoke: false,
  history: [],
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(handlers: Record<string, (args: Record<string, unknown>) => Reply>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "holds_permission") return { data: true, error: null };
    const h = handlers[name];
    return h
      ? h((args ?? {}) as Record<string, unknown>)
      : { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) =>
  supabaseMock.rpc.mock.calls
    .filter((c) => c[0] === name)
    .map((c) => c[1] as Record<string, unknown>);
const ok = (data: unknown) => async () => ({ data, error: null });

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
});

describe("Verified Maker queue", () => {
  it("lists the requests with their evidence, and marks one the reviewer cannot decide", async () => {
    serve({
      maker_verification_queue: ok({
        items: [item(1), item(2, { can_decide: false })],
        next: null,
      }),
    });
    renderApp("/maker-verifications");
    expect(await screen.findAllByText("Shop 1")).not.toHaveLength(0);
    expect(screen.getAllByText(/2 photos/).length).toBeGreaterThan(0);
    expect(screen.getAllByText("You cannot decide this one").length).toBeGreaterThan(0);
    expect(calls("maker_verification_queue")[0]).toMatchObject({
      p_status: "pending",
      p_after: null,
    });
  });

  it("asks for the other tab through the URL", async () => {
    serve({ maker_verification_queue: ok({ items: [], next: null }) });
    renderApp("/maker-verifications?status=revoked");
    expect(await screen.findByText("No requests in this list")).toBeTruthy();
    expect(calls("maker_verification_queue")[0]).toMatchObject({ p_status: "revoked" });
  });

  it("does not read a forbidden load as an empty queue", async () => {
    serve({
      maker_verification_queue: async () => ({ data: null, error: { message: "forbidden" } }),
    });
    renderApp("/maker-verifications");
    expect(await screen.findByText("You do not have access to this desk")).toBeTruthy();
    expect(screen.queryByText("No requests in this list")).toBeNull();
  });
});

describe("Verified Maker request screen", () => {
  it("shows the evidence: photo buttons, the location with its warning, and the video link as text with its domain", async () => {
    serve({ maker_verification_detail: ok(detail()) });
    renderApp(`/maker-verifications/${ID}`);
    expect(await screen.findByText("Block printing since 2010")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open photo 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open photo 2" })).toBeTruthy();
    expect(screen.getByText("26.9124, 75.7873 (about 12 m)")).toBeTruthy();
    expect(screen.getByText(/not proof that the photos were taken there/)).toBeTruthy();
    expect(screen.getByText("https://videos.example.test/making?id=1")).toBeTruthy();
    const link = screen.getByRole("link", { name: "Open the link from videos.example.test" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("opens a photo through the Edge Function, in a new window without opener", async () => {
    serve({ maker_verification_detail: ok(detail()) });
    supabaseMock.functions.invoke.mockResolvedValue({
      data: { url: "https://signed.test/p?t=1" },
      error: null,
    });
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    const user = userEvent.setup();
    renderApp(`/maker-verifications/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Open photo 2" }));
    await waitFor(() =>
      expect(open).toHaveBeenCalledWith(
        "https://signed.test/p?t=1",
        "_blank",
        "noopener,noreferrer",
      ),
    );
    expect(supabaseMock.functions.invoke).toHaveBeenCalledWith("maker-evidence-url", {
      body: { verification_id: ID, index: 1 },
    });
    open.mockRestore();
  });

  it("approves with the version it loaded and a fresh idempotency key", async () => {
    serve({
      maker_verification_detail: ok(detail({ version: 3 })),
      review_maker_verification: ok({
        id: ID,
        status: "passed",
        badge_valid_to: "2027-12-14",
        version: 4,
      }),
    });
    const user = userEvent.setup();
    renderApp(`/maker-verifications/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Approve and give the badge" }));
    await waitFor(() => expect(calls("review_maker_verification")).toHaveLength(1));
    const a = calls("review_maker_verification")[0]!;
    expect(a).toMatchObject({
      p_id: ID,
      p_decision: "approve",
      p_reason: null,
      p_expected_version: 3,
    });
    expect(typeof a.p_idempotency_key).toBe("string");
    expect(await screen.findByText("Decision saved.")).toBeTruthy();
  });

  it("will not reject without a reason, then rejects with it", async () => {
    serve({
      maker_verification_detail: ok(detail()),
      review_maker_verification: ok({ id: ID, status: "failed", badge_valid_to: null, version: 2 }),
    });
    const user = userEvent.setup();
    renderApp(`/maker-verifications/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Reject" }));
    await user.click(screen.getByRole("button", { name: "Reject request" }));
    expect(await screen.findByText("Write the reason the seller will read.")).toBeTruthy();
    expect(calls("review_maker_verification")).toHaveLength(0);
    await pasteInto(user, screen.getByLabelText(/^Reason/), "Photos are too dark");
    await user.click(screen.getByRole("button", { name: "Reject request" }));
    await waitFor(() => expect(calls("review_maker_verification")).toHaveLength(1));
    expect(calls("review_maker_verification")[0]).toMatchObject({
      p_decision: "reject",
      p_reason: "Photos are too dark",
    });
  });

  it("hides the decision buttons and explains why when the reviewer onboarded the seller", async () => {
    serve({ maker_verification_detail: ok(detail({ can_decide: false })) });
    renderApp(`/maker-verifications/${ID}`);
    expect(await screen.findByText(/You cannot decide this request/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Approve and give the badge" })).toBeNull();
  });

  it("maps the server's maker_checker refusal and a stale version to plain sentences", async () => {
    serve({
      maker_verification_detail: ok(detail()),
      review_maker_verification: async () => ({ data: null, error: { message: "stale_version" } }),
    });
    const user = userEvent.setup();
    renderApp(`/maker-verifications/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Approve and give the badge" }));
    expect(await screen.findByText(/Someone else changed this request/)).toBeTruthy();
  });

  it("says when the badge length is not set", async () => {
    serve({
      maker_verification_detail: ok(detail()),
      review_maker_verification: async () => ({ data: null, error: { message: "config_missing" } }),
    });
    const user = userEvent.setup();
    renderApp(`/maker-verifications/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Approve and give the badge" }));
    expect(await screen.findByText(/badge length is not set yet/)).toBeTruthy();
  });

  it("withdraws a valid badge with a reason, using the loaded version", async () => {
    serve({
      maker_verification_detail: ok(
        detail({
          status: "passed",
          version: 2,
          can_decide: false,
          can_revoke: true,
          badge_valid_to: "2027-12-14",
        }),
      ),
      revoke_maker_badge: ok({ id: ID, status: "revoked", version: 3 }),
    });
    const user = userEvent.setup();
    renderApp(`/maker-verifications/${ID}`);
    await user.click(await screen.findByRole("button", { name: "Withdraw the badge" }));
    await pasteInto(user, screen.getByLabelText(/^Reason/), "Complaint upheld");
    await user.click(screen.getByRole("button", { name: "Withdraw badge" }));
    await waitFor(() => expect(calls("revoke_maker_badge")).toHaveLength(1));
    expect(calls("revoke_maker_badge")[0]).toMatchObject({
      p_id: ID,
      p_reason: "Complaint upheld",
      p_expected_version: 2,
    });
    expect(await screen.findByText("The badge was withdrawn.")).toBeTruthy();
  });

  it("explains that the approver cannot withdraw their own approval", async () => {
    serve({
      maker_verification_detail: ok(
        detail({ status: "passed", can_decide: false, can_revoke: false }),
      ),
    });
    renderApp(`/maker-verifications/${ID}`);
    const box = (await screen.findByText("Your decision")).closest("div")!;
    expect(within(box).getByText(/You cannot withdraw this badge/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Withdraw the badge" })).toBeNull();
  });
});
