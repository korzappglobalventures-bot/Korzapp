import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "use-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../../packages/i18n/locales/en/fulfilment.json";
import { CourierPanel } from "./courier-panel";

const api = vi.hoisted(() => ({ fetchCourier: vi.fn(), advanceCourier: vi.fn() }));
vi.mock("./courier-api", () => api);
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="/labels/x">{children}</a>,
}));

const SHIP = "6f1f5a38-0000-4000-8000-000000000002";
const data = (over: Record<string, unknown> = {}) => ({
  shipment_id: SHIP,
  status: "ready_to_ship",
  can_advance: true,
  awb: {
    code: "KZ1234ABCD",
    courier_name: "Mock Express",
    status: "pickup_scheduled",
    weight_g: 400,
    weight_band: "w500",
    pickup_scheduled_at: null,
    delivery_attempts: 0,
    tracking_url: null,
  },
  ndr: null,
  events: [{ status: "booked", at: "2026-12-19T10:00:00Z" }],
  ...over,
});
const view = (mode = "COURIER") =>
  render(
    <IntlProvider locale="en" messages={{ fulfilment: en }}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <CourierPanel shipmentId={SHIP} mode={mode} />
      </QueryClientProvider>
    </IntlProvider>,
  );

describe("CourierPanel", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the waybill, the label link and the timeline", async () => {
    api.fetchCourier.mockResolvedValue(data());
    view();
    expect(await screen.findByText(/KZ1234ABCD/)).toBeTruthy();
    expect(screen.getByText("Courier: Pickup scheduled")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Print the shipping label" })).toBeTruthy();
    expect(screen.getByText(/Courier booked/)).toBeTruthy();
  });

  it("renders nothing for another delivery mode and never asks the database", () => {
    view("SELF");
    expect(api.fetchCourier).not.toHaveBeenCalled();
  });

  it("says a courier will be booked when there is no waybill yet", async () => {
    api.fetchCourier.mockResolvedValue(data({ awb: null, events: [] }));
    view();
    expect(await screen.findByText(/A courier is booked for you/)).toBeTruthy();
  });

  it("Advance now calls the test action", async () => {
    api.fetchCourier.mockResolvedValue(data());
    api.advanceCourier.mockResolvedValue({ result: "applied" });
    const user = userEvent.setup();
    view();
    await user.click(await screen.findByRole("button", { name: "Advance now (test)" }));
    expect(api.advanceCourier).toHaveBeenCalledWith(SHIP, null);
  });

  it("hides the test tools when the database says it is not a test system", async () => {
    api.fetchCourier.mockResolvedValue(data({ can_advance: false }));
    view();
    await screen.findByText(/KZ1234ABCD/);
    expect(screen.queryByRole("button", { name: "Advance now (test)" })).toBeNull();
  });

  it("offers the customer's answer shortcuts only while a question is open", async () => {
    api.fetchCourier.mockResolvedValue(
      data({
        awb: { ...data().awb, status: "delivery_attempt_failed", delivery_attempts: 1 },
        ndr: {
          case_id: "c1",
          attempt_no: 1,
          reason: "customer_unavailable",
          status: "open",
          reply_by: null,
          can_reply: true,
        },
      }),
    );
    api.advanceCourier.mockResolvedValue({ result: "applied" });
    const user = userEvent.setup();
    view();
    expect(await screen.findByText(/We asked the customer/)).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Customer asks to send it back (test)" }));
    expect(api.advanceCourier).toHaveBeenCalledWith(SHIP, "return");
  });
});
