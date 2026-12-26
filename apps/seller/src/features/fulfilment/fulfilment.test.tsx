import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessCache } from "../auth/access";
import { renderApp } from "../../test/render-app";
import { fakeSession, resetSupabaseMock, setSession, supabaseMock } from "../../test/supabase-mock";
import { mapFulfilmentError } from "./errors";

vi.mock("../../lib/supabase", async () => ({
  supabase: (await import("../../test/supabase-mock")).supabaseMock,
}));
// jsdom has no createImageBitmap or canvas encoding: the compressor is replaced, the upload path is what is under test.
vi.mock("../products/product-image", async (orig) => ({
  ...(await orig<typeof import("../products/product-image")>()),
  compressProductImage: vi.fn(async (file: File) => {
    if (!file.type.startsWith("image/")) {
      const { ImageError } = await import("../products/product-image");
      throw new ImageError("type");
    }
    return new Blob(["webp"], { type: "image/webp" });
  }),
}));

const SELLER = "56200000-0000-7000-8000-000000000001";
const SHIP = "6f1f5a38-0000-4000-8000-000000000001";
const detail = (status: string) => ({
  shipment_id: SHIP,
  order_no: "KZ-ABC123",
  status,
  delivery_mode: "SELF",
  payment_method: "cod",
  cod_amount_paise: 40000,
  total_paise: 40000,
  placed_at: "2026-12-11T10:00:00Z",
  items: [
    {
      title: "Blue Pot",
      variant: undefined,
      qty: 1,
      unit_price_paise: 40000,
      line_total_paise: 40000,
    },
  ],
});
const actions = (over: Record<string, unknown> = {}) => ({
  shipment_id: SHIP,
  status: "seller_accepted",
  delivery_mode: "SELF",
  is_made_to_order: false,
  has_pack_proof: false,
  pack_proof_path: null,
  next: ["add_pack_proof", "mark_packed"],
  dispatch_supported: true,
  has_invoice: true,
  timeline: [],
  ...over,
});
const invoice = {
  invoice_id: "i1",
  number: "INV/26-27/0001",
  doc_type: "INV",
  status: "issued",
  issued_at: "2026-12-11T10:05:00Z",
  fy: "2026-27",
  seller: {
    legal_name: "Ful One Pvt Ltd",
    tax_id: "08AAAAA6201A1Z5",
    tax_segment: "A",
    address: { line1: "1 Road" },
    pincode: "302001",
  },
  customer: { name: "C1", city: "Jaipur" },
  place_of_supply_state: "08",
  taxable_paise: 40000,
  cgst_paise: 0,
  sgst_paise: 0,
  igst_paise: 0,
  round_off_paise: 0,
  total_paise: 40000,
  irn: null,
  lines: [
    {
      description: "Blue Pot",
      hsn: "6913",
      qty: 1,
      taxable_paise: 40000,
      gst_rate_bps: 0,
      cgst_paise: 0,
      sgst_paise: 0,
      igst_paise: 0,
    },
  ],
};

type Handler = (args: Record<string, unknown>) => unknown;
/** The shared FileInput hides the native input beside its labelled button: reach the input through the button. */
async function fileInputOf(label: string): Promise<HTMLInputElement> {
  const button = await screen.findByLabelText(label);
  return button.parentElement!.querySelector("input[type=file]") as HTMLInputElement;
}

function serve(handlers: Record<string, Handler>, status = "seller_accepted") {
  supabaseMock.rpc.mockImplementation(async (name, args) => {
    if (name === "current_seller_ids") return { data: [SELLER], error: null };
    if (name === "get_seller_order") return { data: detail(status), error: null };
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

describe("mapFulfilmentError", () => {
  it("maps server codes", () => {
    expect(mapFulfilmentError(new Error("pack_proof_required"))).toBe("packProofRequired");
    expect(mapFulfilmentError(new Error("mode_not_supported"))).toBe("modeNotSupported");
    expect(mapFulfilmentError(new Error("Failed to fetch"))).toBe("network");
  });
});

describe("fulfilment panel", () => {
  it("keeps Mark as packed off until there is a pack photo", async () => {
    serve({ seller_shipment_actions: () => actions() });
    renderApp(`/orders/${SHIP}`);
    const packed = await screen.findByRole("button", { name: "Mark as packed" });
    expect((packed as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Add a pack photo to mark the order as packed.")).toBeTruthy();
  });

  it("uploads the pack photo to the private bucket under the shipment, then records it", async () => {
    const upload = vi.fn(async (path: string, _b?: Blob, _o?: unknown) => ({
      data: { path },
      error: null,
    }));
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    serve({
      seller_shipment_actions: () => actions(),
      seller_add_pack_proof: () => actions({ has_pack_proof: true }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.upload(
      await fileInputOf("Pack photo"),
      new File(["x"], "pack.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Save pack photo" }));
    await waitFor(() => expect(calls("seller_add_pack_proof")).toHaveLength(1));
    expect(supabaseMock.storage.from).toHaveBeenCalledWith("pack-proof");
    const path = String(upload.mock.calls[0]![0]);
    expect(path).toMatch(new RegExp(`^sellers/${SELLER}/shipments/${SHIP}/[0-9a-f-]{36}\\.webp$`));
    expect(calls("seller_add_pack_proof")[0]![1]).toEqual({
      p_shipment_id: SHIP,
      p_storage_path: path,
    });
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Mark as packed" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    );
  });

  it("refuses a file that is not a photo without uploading", async () => {
    const upload = vi.fn();
    supabaseMock.storage.from.mockReturnValue({ upload } as never);
    serve({ seller_shipment_actions: () => actions() });
    const user = userEvent.setup({ applyAccept: false });
    renderApp(`/orders/${SHIP}`);
    await user.upload(
      await fileInputOf("Pack photo"),
      new File(["x"], "a.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Save pack photo" }));
    expect(await screen.findByText("Choose a photo (JPG, PNG or WebP).")).toBeTruthy();
    expect(upload).not.toHaveBeenCalled();
  });

  it("marks packed, then offers dispatch as Out for delivery for SELF", async () => {
    serve(
      {
        seller_shipment_actions: () => actions({ has_pack_proof: true }),
        seller_mark_packed: () =>
          actions({ status: "packed", has_pack_proof: true, next: ["add_pack_proof", "dispatch"] }),
        seller_dispatch: () =>
          actions({ status: "out_for_delivery", has_pack_proof: true, next: [] }),
      },
      "seller_accepted",
    );
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.click(await screen.findByRole("button", { name: "Mark as packed" }));
    await waitFor(() => expect(calls("seller_mark_packed")).toHaveLength(1));
    expect(calls("seller_mark_packed")[0]![1]).toEqual({ p_shipment_id: SHIP });
    expect(await screen.findByText("Marked as packed.")).toBeTruthy(); // the toast
    await user.click(await screen.findByRole("button", { name: "Out for delivery" }));
    await waitFor(() => expect(calls("seller_dispatch")).toHaveLength(1));
    expect(await screen.findByText("Order sent out for delivery.")).toBeTruthy(); // the toast
    expect(await screen.findByText("This order is out for delivery.")).toBeTruthy();
  });

  it("shows Ready for pickup for PICKUP orders", async () => {
    serve(
      {
        seller_shipment_actions: () =>
          actions({
            status: "packed",
            delivery_mode: "PICKUP",
            has_pack_proof: true,
            next: ["add_pack_proof", "dispatch"],
          }),
      },
      "packed",
    );
    renderApp(`/orders/${SHIP}`);
    expect(await screen.findByRole("button", { name: "Ready for pickup" })).toBeTruthy();
  });

  // The steps card no longer repeats "booked automatically": the rider card says it once (rider-booking tests).
  it("gives a rider-delivery seller no dispatch button and no repeated booking sentence", async () => {
    serve(
      {
        seller_shipment_actions: () =>
          actions({
            status: "packed",
            delivery_mode: "HYPERLOCAL",
            dispatch_supported: false,
            has_pack_proof: true,
            next: ["add_pack_proof"],
          }),
      },
      "packed",
    );
    renderApp(`/orders/${SHIP}`);
    expect(await screen.findByText("Pack photo")).toBeTruthy();
    expect(screen.queryByText(/booked for this order automatically/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Out for delivery" })).toBeNull();
  });

  it("offers the production steps for made-to-order items", async () => {
    serve({
      seller_shipment_actions: () =>
        actions({ is_made_to_order: true, next: ["start_production", "add_pack_proof"] }),
      seller_start_production: () =>
        actions({ is_made_to_order: true, status: "in_production", next: ["mark_ready"] }),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.click(await screen.findByRole("button", { name: "Start making it" }));
    await waitFor(() => expect(calls("seller_start_production")).toHaveLength(1));
    expect(await screen.findByRole("button", { name: "Mark as ready" })).toBeTruthy();
  });

  it("explains a refusal from the server", async () => {
    serve({
      seller_shipment_actions: () => actions({ has_pack_proof: true }),
      seller_mark_packed: () => new Error("invalid_state"),
    });
    const user = userEvent.setup();
    renderApp(`/orders/${SHIP}`);
    await user.click(await screen.findByRole("button", { name: "Mark as packed" }));
    expect(
      await screen.findByText("That step is not possible right now. Refresh and check the order."),
    ).toBeTruthy();
  });

  it("links to the invoice", async () => {
    serve({ seller_shipment_actions: () => actions() });
    renderApp(`/orders/${SHIP}`);
    const link = await screen.findByRole("link", { name: "View invoice" });
    expect(link.getAttribute("href")).toBe(`/invoices/${SHIP}`);
  });
});

describe("invoice", () => {
  it("shows the seller, the customer, the lines and the total", async () => {
    serve({ seller_get_invoice: () => invoice });
    renderApp(`/invoices/${SHIP}`);
    expect(await screen.findByText("No. INV/26-27/0001")).toBeTruthy();
    expect(screen.getByText("Ful One Pvt Ltd")).toBeTruthy();
    expect(screen.getByText("Tax ID: 08AAAAA6201A1Z5")).toBeTruthy();
    expect(screen.getByText("Blue Pot")).toBeTruthy();
    expect(screen.getByText("Jaipur")).toBeTruthy();
    expect(screen.getAllByText(/400/).length).toBeGreaterThan(0);
    expect(calls("seller_get_invoice")[0]![1]).toEqual({ p_shipment_id: SHIP });
  });

  it("prints", async () => {
    const print = vi.spyOn(window, "print").mockImplementation(() => undefined);
    serve({ seller_get_invoice: () => invoice });
    const user = userEvent.setup();
    renderApp(`/invoices/${SHIP}`);
    await user.click(await screen.findByRole("button", { name: "Print invoice" }));
    expect(print).toHaveBeenCalled();
    print.mockRestore();
  });

  it("says when there is no invoice, and shows an error otherwise", async () => {
    serve({ seller_get_invoice: () => new Error("not_found") });
    const { unmount } = renderApp(`/invoices/${SHIP}`);
    expect(await screen.findByText("No invoice for this order yet")).toBeTruthy();
    unmount();
    serve({ seller_get_invoice: () => new Error("boom") });
    renderApp(`/invoices/${SHIP}`);
    expect(
      await screen.findByText("Could not load the invoice", {}, { timeout: 4000 }),
    ).toBeTruthy();
  });
});
