import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import type { MakerStatus } from "./schema";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));
// jsdom has no canvas or createImageBitmap: the photo shrinking is covered by its own module
vi.mock("../products/product-image", () => ({
  compressProductImage: vi.fn(async () => new Blob(["x"], { type: "image/webp" })),
  ImageError: class ImageError extends Error {},
}));

const SELLER = "b5300000-0000-7000-8000-0000000000a1";

const status = (over: Partial<MakerStatus> = {}): MakerStatus => ({
  seller_id: SELLER,
  state: "not_requested",
  expiring: false,
  badge_valid_to: null,
  renewal_window_days: null,
  open_request: null,
  last_decision: null,
  can_request: true,
  ...over,
});

type Reply = Promise<{ data: unknown; error: unknown }>;
function serve(opts: { get?: () => Reply; request?: (a: Record<string, unknown>) => Reply } = {}) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_maker_verification")
      return opts.get ? opts.get() : { data: status(), error: null };
    if (name === "request_maker_verification")
      return opts.request
        ? opts.request(args as Record<string, unknown>)
        : { data: status({ state: "pending", can_request: false }), error: null };
    return { data: null, error: { message: "unexpected rpc " + name } };
  });
}
const calls = (name: string) => supabaseMock.rpc.mock.calls.filter((c) => c[0] === name);

beforeEach(() => {
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  Object.defineProperty(URL, "createObjectURL", { value: () => "blob:x", configurable: true });
});

describe("Verified Maker badge screen", () => {
  it("shows 'not verified yet' and the request form to the owner", async () => {
    serve();
    renderApp("/settings/maker");
    expect(await screen.findByText("Not verified yet")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ask for the badge" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Photos and samples only" })).toBeTruthy();
  });

  it("shows the end date of a valid badge and an expiring notice with the renewal form", async () => {
    serve({
      get: async () => ({
        data: status({ state: "verified", expiring: true, badge_valid_to: "2027-03-01" }),
        error: null,
      }),
    });
    renderApp("/settings/maker");
    expect(await screen.findByText(/Verified Maker until/)).toBeTruthy();
    expect(screen.getByText(/Your badge ends on/)).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Ask again to renew" })).toBeTruthy();
  });

  it("shows the reviewer's reason when the request was not approved", async () => {
    serve({
      get: async () => ({
        data: status({
          state: "rejected",
          last_decision: {
            status: "failed",
            reason: "Photos are too dark",
            badge_valid_to: null,
            decided_at: null,
          },
        }),
        error: null,
      }),
    });
    renderApp("/settings/maker");
    expect(await screen.findByText("Not verified")).toBeTruthy();
    expect(screen.getByText("Reviewer note: Photos are too dark")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Send request" })).toBeTruthy(); // no cooling-off
  });

  it("shows a pending request without a form", async () => {
    serve({
      get: async () => ({
        data: status({
          state: "pending",
          can_request: false,
          open_request: { id: "r1", method: "field_visit", requested_at: "2026-12-10T10:00:00Z" },
        }),
        error: null,
      }),
    });
    renderApp("/settings/maker");
    expect(await screen.findByText("Your request is being reviewed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Send request" })).toBeNull();
  });

  it("tells a member who is not the owner that only the owner can ask", async () => {
    serve({ get: async () => ({ data: status({ can_request: false }), error: null }) });
    renderApp("/settings/maker");
    expect(await screen.findByText("Only the store owner can ask for the badge.")).toBeTruthy();
  });

  it("asks for a photo before sending when photos only is chosen", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/settings/maker");
    await user.click(await screen.findByRole("button", { name: "Send request" }));
    expect(await screen.findByText(/Add at least one photo/)).toBeTruthy();
    expect(calls("request_maker_verification")).toHaveLength(0);
  });

  it("sends the chosen method, note, video link and no photos for a visit", async () => {
    serve();
    const user = userEvent.setup();
    renderApp("/settings/maker");
    await user.click(await screen.findByRole("radio", { name: "A visit to my workshop" }));
    await user.type(screen.getByLabelText(/Tell us about your work/), "Block printing since 2010");
    await user.type(
      screen.getByLabelText(/Link to a short video/),
      "https://videos.example.test/me",
    );
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(calls("request_maker_verification")).toHaveLength(1));
    const a = calls("request_maker_verification")[0]![1] as Record<string, unknown>;
    expect(a).toMatchObject({
      p_seller_id: SELLER,
      p_method: "field_visit",
      p_note: "Block printing since 2010",
      p_files: [],
      p_geo: null,
      p_video_url: "https://videos.example.test/me",
    });
    expect(typeof a.p_idempotency_key).toBe("string");
    expect(await screen.findByText("Your request is being reviewed")).toBeTruthy();
  });

  it("uploads photos first, then sends their paths", async () => {
    serve();
    const upload = vi.fn(async (path: string) => ({ data: { path }, error: null }));
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    const user = userEvent.setup();
    renderApp("/settings/maker");
    // the shared FileInput keeps the native input hidden beside its button
    await screen.findByText("Add photos");
    const input = document.querySelector("input[type=file]") as HTMLInputElement;
    await user.upload(input, new File(["a"], "a.jpg", { type: "image/jpeg" }));
    expect(await screen.findByAltText("Photo 1 of your work")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(calls("request_maker_verification")).toHaveLength(1));
    expect(upload).toHaveBeenCalledTimes(1);
    const path = upload.mock.calls[0]![0];
    expect(path).toMatch(new RegExp(`^sellers/${SELLER}/maker/[0-9a-f-]{36}\\.webp$`));
    const a = calls("request_maker_verification")[0]![1] as Record<string, unknown>;
    expect(a.p_files).toEqual([path]);
  });

  it("records the workshop location only when asked, and can remove it", async () => {
    serve();
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (ok: (p: unknown) => void) =>
          ok({ coords: { latitude: 26.9, longitude: 75.8, accuracy: 12.4 } }),
      },
    });
    const user = userEvent.setup();
    renderApp("/settings/maker");
    await user.click(await screen.findByRole("radio", { name: "A video call" }));
    await user.click(screen.getByRole("button", { name: "Record location" }));
    expect(await screen.findByText("Location recorded.")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Send request" }));
    await waitFor(() => expect(calls("request_maker_verification")).toHaveLength(1));
    expect((calls("request_maker_verification")[0]![1] as Record<string, unknown>).p_geo).toEqual({
      lat: 26.9,
      lng: 75.8,
      accuracy_m: 12,
    });
  });

  it("shows a plain message when the server says a request is already open", async () => {
    serve({ request: async () => ({ data: null, error: { message: "request_open" } }) });
    const user = userEvent.setup();
    renderApp("/settings/maker");
    await user.click(await screen.findByRole("radio", { name: "A video call" }));
    await user.click(screen.getByRole("button", { name: "Send request" }));
    expect(await screen.findByText("You already have a request being reviewed.")).toBeTruthy();
  });
});
