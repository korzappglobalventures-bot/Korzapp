import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { evidencePath } from "./api";
import { mapReturnsError } from "./errors";
import { buildRestock, checkQc, isValidCode } from "./handover";
import { pickupAnswerSchema, returnDetailSchema } from "./schema";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));
// jsdom cannot encode WebP: the compressor is replaced, the upload path is what is under test.
vi.mock("../products/product-image", async (orig) => ({
  ...(await orig<typeof import("../products/product-image")>()),
  compressProductImage: vi.fn(async () => new Blob(["webp"], { type: "image/webp" })),
}));

const SELLER = "56800000-0000-7000-8000-000000000001";
const RET = "a1320000-0000-7000-8000-000000000001";

const detail = (over: Record<string, unknown> = {}) => ({
  return_id: RET,
  short_code: "RA1320000",
  status: "pickup_scheduled",
  group: "in_progress",
  created_at: "2026-12-15T10:00:00Z",
  order_no: "KZ-2001",
  shipment_id: "5a000000-0000-7000-8000-000000000001",
  customer_choice: "pickup",
  can_answer: false,
  can_confirm_pickup: true,
  can_record_qc: false,
  code: { attempts_left: 5 },
  qc: null,
  refund: { state: "none" },
  lines: [
    {
      order_item_id: "i1",
      title: "Blue Pot",
      qty: 2,
      reason_code: "damaged",
      reason_kind: "fault",
    },
    { order_item_id: "i2", title: "Red Cup", qty: 1, reason_code: "damaged", reason_kind: "fault" },
  ],
  events: [],
  photos: [],
  ...over,
});

type Handler = (args: Record<string, unknown>) => unknown;
let AGENT = false;
const upload = vi.fn();
function serve(handlers: Record<string, Handler>) {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "my_seller_access")
      return { data: { seller_count: 1, agent_only: AGENT }, error: null };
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
const photo = () => new File(["x"], "item.jpg", { type: "image/jpeg" });

beforeEach(() => {
  AGENT = false;
  resetSupabaseMock();
  clearAccessCache();
  setSession(fakeSession());
  upload.mockReset();
  upload.mockImplementation(async (path: string) => ({ data: { path }, error: null }));
  supabaseMock.storage.from.mockReturnValue({ upload } as never);
});

/** The shared FileInput hides the native input beside its labelled button: reach the input through the button. */
function fileInputOf(label: RegExp): HTMLInputElement {
  return screen
    .getByLabelText(label)
    .parentElement!.querySelector("input[type=file]") as HTMLInputElement;
}

describe("pure helpers", () => {
  it("builds the evidence path the server accepts", () => {
    const p = evidencePath(SELLER, "0b0b0b0b-0000-4000-8000-000000000001");
    expect(p).toBe(`sellers/${SELLER}/returns/0b0b0b0b-0000-4000-8000-000000000001.webp`);
    expect(p).toMatch(/^sellers\/[0-9a-f-]{36}\/returns\/[0-9a-f-]{36}\.webp$/);
  });
  it("accepts only six digits", () => {
    expect(isValidCode("123456")).toBe(true);
    expect(isValidCode("12345")).toBe(false);
    expect(isValidCode("12345a")).toBe(false);
  });
  it("validates the check: a fail needs notes and a photo", () => {
    expect(checkQc({ outcome: "fail", notes: "no", photoCount: 1 })).toBe("notes");
    expect(checkQc({ outcome: "fail", notes: "x".repeat(501), photoCount: 1 })).toBe("notes");
    expect(checkQc({ outcome: "fail", notes: "Cracked lid", photoCount: 0 })).toBe("photo");
    expect(checkQc({ outcome: "fail", notes: "Cracked lid", photoCount: 1 })).toBe("ok");
    expect(checkQc({ outcome: "pass", notes: "", photoCount: 0 })).toBe("ok");
    expect(checkQc({ outcome: "pass", notes: "ab", photoCount: 0 })).toBe("notes");
  });
  it("clamps the put-back quantity to 0..line quantity and drops zeros", () => {
    const lines = [
      { order_item_id: "i1", qty: 2 },
      { order_item_id: "i2", qty: 1 },
      { order_item_id: "i3", qty: 4 },
    ];
    expect(buildRestock(lines, { i1: 9, i2: 0, i3: -3 })).toEqual([
      { order_item_id: "i1", qty: 2 },
    ]);
  });
  it("maps the new server codes", () => {
    expect(mapReturnsError(new Error("photo_invalid"))).toBe("photoInvalid");
    expect(mapReturnsError(new Error("code_not_issued"))).toBe("codeNotIssued");
  });
  it("reads both answers of the pickup call and drops any amount of the refund", () => {
    expect(
      pickupAnswerSchema.parse({ ok: true, status: "return_picked_up", duplicate: false }).ok,
    ).toBe(true);
    const bad = pickupAnswerSchema.parse({ ok: false, error: "code_invalid", attempts_left: 3 });
    expect(bad.ok === false && bad.attempts_left).toBe(3);
    const d = returnDetailSchema.parse(
      detail({ refund: { state: "pending", amount_paise: 1234 } }),
    );
    expect(JSON.stringify(d)).not.toContain("1234");
  });
});

describe("hand-over panel", () => {
  it("shows only when the server says so", async () => {
    serve({ seller_return_detail: () => detail({ can_confirm_pickup: false }) });
    renderApp(`/returns/${RET}`);
    await screen.findByText(/Blue Pot/);
    expect(screen.queryByText("Hand-over")).toBeNull();
  });

  it("is hidden for a delivery-agent-only user", async () => {
    AGENT = true;
    serve({ seller_return_detail: () => detail() });
    renderApp(`/returns/${RET}`);
    await screen.findByText(/Blue Pot/);
    await waitFor(() => expect(calls("my_seller_access").length).toBeGreaterThan(0));
    expect(screen.queryByText("Hand-over")).toBeNull();
    expect(screen.queryByLabelText(/Return code/)).toBeNull();
  });

  it("will not ask for a confirmation until the code has six digits", async () => {
    serve({ seller_return_detail: () => detail() });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.type(await screen.findByLabelText(/Return code/), "12a45");
    await user.click(screen.getByRole("button", { name: "Confirm hand-over" }));
    expect(await screen.findByText("Type the 6 digits of the return code.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls("seller_confirm_return_pickup")).toHaveLength(0);
  });

  it("sends the code, name and photos after a confirmation, with no location when skipped", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_confirm_return_pickup: () => ({
        ok: true,
        status: "return_picked_up",
        duplicate: false,
      }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.type(await screen.findByLabelText(/Return code/), "123456");
    await user.type(screen.getByLabelText(/Handed over by/), "Ravi");
    await user.upload(fileInputOf(/Photos of the item/), photo());
    await user.click(screen.getByRole("button", { name: "Confirm hand-over" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(calls("seller_confirm_return_pickup")).toHaveLength(0);
    await user.click(within(dialog).getByRole("button", { name: "Yes, confirm" }));
    await waitFor(() => expect(calls("seller_confirm_return_pickup")).toHaveLength(1));
    const args = calls("seller_confirm_return_pickup")[0]![1] as Record<string, unknown>;
    expect(args).toMatchObject({ p_id: RET, p_code: "123456", p_gps: null, p_handed_by: "Ravi" });
    const photos = args.p_photos as string[];
    expect(photos).toHaveLength(1);
    expect(photos[0]).toMatch(new RegExp(`^sellers/${SELLER}/returns/[0-9a-f-]{36}\\.webp$`));
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("return-evidence");
    expect(upload.mock.calls[0]![2]).toMatchObject({ contentType: "image/webp", upsert: false });
  });

  it("says how many tries are left after a wrong code, as an answer and not an error", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_confirm_return_pickup: () => ({ ok: false, error: "code_invalid", attempts_left: 3 }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.type(await screen.findByLabelText(/Return code/), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm hand-over" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Yes, confirm" }),
    );
    expect(await screen.findByText("That code is not right. You have 3 tries left.")).toBeTruthy();
  });

  it("says when the code is locked and until when", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_confirm_return_pickup: () => ({
        ok: false,
        error: "code_locked",
        attempts_left: 0,
        locked_until: "2099-01-01T10:00:00Z",
      }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.type(await screen.findByLabelText(/Return code/), "000000");
    await user.click(screen.getByRole("button", { name: "Confirm hand-over" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Yes, confirm" }),
    );
    expect(await screen.findByText(/Too many wrong codes\. Try again after/)).toBeTruthy();
  });

  it("explains a missing code in plain words", async () => {
    serve({
      seller_return_detail: () => detail(),
      seller_confirm_return_pickup: () => new Error("code_not_issued"),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.type(await screen.findByLabelText(/Return code/), "123456");
    await user.click(screen.getByRole("button", { name: "Confirm hand-over" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Yes, confirm" }),
    );
    expect(await screen.findByText("No return code exists for this return yet.")).toBeTruthy();
  });
});

describe("check the item", () => {
  const qcDetail = (over: Record<string, unknown> = {}) =>
    detail({ status: "return_picked_up", can_confirm_pickup: false, can_record_qc: true, ...over });

  it("records a pass with the quantities put back", async () => {
    serve({
      seller_return_detail: () => qcDetail(),
      seller_record_return_qc: () => ({ return_id: RET, status: "qc_passed", duplicate: false }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    const first = await screen.findByLabelText(/Blue Pot/);
    await user.clear(first);
    await user.type(first, "1");
    await user.click(screen.getByRole("button", { name: "Save the result" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Yes, save" }),
    );
    await waitFor(() => expect(calls("seller_record_return_qc")).toHaveLength(1));
    expect(calls("seller_record_return_qc")[0]![1]).toEqual({
      p_id: RET,
      p_outcome: "pass",
      p_notes: null,
      p_restock: [
        { order_item_id: "i1", qty: 1 },
        { order_item_id: "i2", qty: 1 },
      ],
      p_photos: [],
    });
  });

  it("will not save a fail without notes, or without a photo", async () => {
    serve({ seller_return_detail: () => qcDetail() });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(
      await screen.findByRole("radio", { name: "There is a problem with the item" }),
    );
    await user.click(screen.getByRole("button", { name: "Save the result" }));
    expect(await screen.findByText("Write between 3 and 500 characters.")).toBeTruthy();
    await user.type(screen.getByLabelText(/What is wrong with the item/), "Lid is cracked");
    await user.click(screen.getByRole("button", { name: "Save the result" }));
    expect(await screen.findByText("Add at least one photo of the problem.")).toBeTruthy();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(calls("seller_record_return_qc")).toHaveLength(0);
  });

  it("records a fail with notes and photo and sends no restock", async () => {
    serve({
      seller_return_detail: () => qcDetail(),
      seller_record_return_qc: () => ({
        return_id: RET,
        status: "qc_failed_claim",
        duplicate: false,
      }),
    });
    const user = userEvent.setup();
    renderApp(`/returns/${RET}`);
    await user.click(
      await screen.findByRole("radio", { name: "There is a problem with the item" }),
    );
    await user.type(screen.getByLabelText(/What is wrong with the item/), "Lid is cracked");
    await user.upload(fileInputOf(/Photos of the problem/), photo());
    await user.click(screen.getByRole("button", { name: "Save the result" }));
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Yes, save" }),
    );
    await waitFor(() => expect(calls("seller_record_return_qc")).toHaveLength(1));
    const a = calls("seller_record_return_qc")[0]![1] as Record<string, unknown>;
    expect(a).toMatchObject({ p_outcome: "fail", p_notes: "Lid is cracked", p_restock: [] });
    expect(a.p_photos as string[]).toHaveLength(1);
  });

  it("is hidden for a delivery-agent-only user", async () => {
    AGENT = true;
    serve({ seller_return_detail: () => qcDetail() });
    renderApp(`/returns/${RET}`);
    await screen.findByText(/Blue Pot/);
    await waitFor(() => expect(calls("my_seller_access").length).toBeGreaterThan(0));
    expect(screen.queryByText("Check the item")).toBeNull();
  });

  it("shows the recorded result and the refund state in words, never an amount", async () => {
    serve({
      seller_return_detail: () =>
        detail({
          status: "refunded",
          can_confirm_pickup: false,
          qc: { outcome: "pass", notes: "All good", at: "2026-12-16T09:00:00Z", restocked: 3 },
          refund: { state: "processed", amount_paise: 123400, due_at: "2026-12-17T09:00:00Z" },
        }),
    });
    renderApp(`/returns/${RET}`);
    expect(await screen.findByText("Item is fine", { exact: false })).toBeTruthy();
    expect(screen.getByText("All good")).toBeTruthy();
    expect(screen.getByText("Put back on the shelf: 3")).toBeTruthy();
    expect(screen.getByText("Done. The refund reached the payment provider.")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/₹|1234|12,34|amount/i);
  });
});
