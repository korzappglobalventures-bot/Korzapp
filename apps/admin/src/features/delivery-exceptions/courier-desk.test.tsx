import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "use-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../../packages/i18n/locales/en/adminDeliveryExceptions.json";
import { CourierDesk } from "./courier-desk";

const api = vi.hoisted(() => ({
  fetchCourierOverview: vi.fn(),
  fetchCourierList: vi.fn(),
  advanceCourierShipment: vi.fn(),
  COURIER_STATUSES: [
    "booked",
    "pickup_scheduled",
    "picked_up",
    "in_transit",
    "out_for_delivery",
    "delivery_attempt_failed",
    "delivered",
    "rto_initiated",
    "rto_in_transit",
    "rto_delivered",
    "lost",
    "damaged",
  ],
}));
vi.mock("./courier-api", () => api);

const SHIP = "73000000-0000-7000-8000-0000000000bb";
const overview = (over: Record<string, unknown> = {}) => ({
  on: true,
  enabled_row: true,
  kill_switch: false,
  bands_ok: true,
  dev_ok: true,
  accounts: [
    {
      provider: "mock",
      status: "sandbox",
      api_version: "mock-1",
      secret_name: "MOCK_COURIER_SECRET",
    },
  ],
  awb_24h: { in_transit: 2 },
  open_ndr: 1,
  config: {},
  ...over,
});
const row = (over: Record<string, unknown> = {}) => ({
  awb_id: "a1",
  shipment_id: SHIP,
  order_no: "1042",
  seller_name: "Rangoli Studio",
  awb_code: "KZ1234ABCD",
  courier_name: "Mock Express",
  status: "delivery_attempt_failed",
  weight_g: 400,
  delivery_attempts: 1,
  fare_paise: 3200,
  created_at: "2026-12-19T10:00:00Z",
  shipment_status: "delivery_failed",
  ndr_open: true,
  ...over,
});
const view = () =>
  render(
    <IntlProvider locale="en" messages={{ adminDeliveryExceptions: en }}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <CourierDesk />
      </QueryClientProvider>
    </IntlProvider>,
  );

describe("CourierDesk", () => {
  beforeEach(() => vi.clearAllMocks());

  it("lists waybills with the test buttons on the test system", async () => {
    api.fetchCourierOverview.mockResolvedValue(overview());
    api.fetchCourierList.mockResolvedValue([row()]);
    api.advanceCourierShipment.mockResolvedValue(undefined);
    const user = userEvent.setup();
    view();
    expect(await screen.findByText(/KZ1234ABCD/)).toBeTruthy();
    await user.click(
      await screen.findByRole("button", { name: "Customer asks to send it back (test)" }),
    );
    expect(api.advanceCourierShipment).toHaveBeenCalledWith(SHIP, "return");
  });

  it("hides every test button when it is not a test system", async () => {
    api.fetchCourierOverview.mockResolvedValue(overview({ dev_ok: false }));
    api.fetchCourierList.mockResolvedValue([row()]);
    view();
    await screen.findByText(/KZ1234ABCD/);
    expect(screen.queryByRole("button", { name: "Advance now (test)" })).toBeNull();
  });

  it("says so when there is nothing to show", async () => {
    api.fetchCourierOverview.mockResolvedValue(overview({ on: false }));
    api.fetchCourierList.mockResolvedValue([]);
    view();
    expect(await screen.findByText(/No courier parcels/)).toBeTruthy();
  });
});
