import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { IntlProvider } from "use-intl";
import { beforeEach, describe, expect, it, vi } from "vitest";
import en from "../../../../../packages/i18n/locales/en/fulfilment.json";
import { RiderBooking } from "./rider-booking";

const api = vi.hoisted(() => ({ fetchRiderBooking: vi.fn(), cancelRiderBooking: vi.fn() }));
vi.mock("./rider-api", () => api);

const SHIP = "6f1f5a38-0000-4000-8000-000000000001";
const data = (over: Record<string, unknown> = {}) => ({
  shipment_id: SHIP,
  status: "packed",
  attempts: 1,
  booking: {
    status: "assigned",
    tracking_url: "https://example.test/t/1",
    rider_label: "Ravi",
    failure_code: null,
    cancel_requested: false,
    can_cancel: true,
  },
  events: [{ status: "booked", at: "2026-12-17T10:00:00Z" }],
  ...over,
});
const view = (mode = "HYPERLOCAL") =>
  render(
    <IntlProvider locale="en" messages={{ fulfilment: en }}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <RiderBooking shipmentId={SHIP} mode={mode} />
      </QueryClientProvider>
    </IntlProvider>,
  );

describe("RiderBooking", () => {
  beforeEach(() => vi.clearAllMocks());

  it("renders nothing and calls nothing for another delivery mode", () => {
    const { container } = view("SELF");
    expect(container.innerHTML).toBe("");
    expect(api.fetchRiderBooking).not.toHaveBeenCalled();
  });

  it("shows the rider, the link and the timeline", async () => {
    api.fetchRiderBooking.mockResolvedValue(data());
    view();
    expect(await screen.findByText(/Rider: Rider assigned/)).toBeTruthy();
    expect(screen.getByText(/Your rider: Ravi/)).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe("https://example.test/t/1");
  });

  it("says a rider will be booked when there is no booking yet", async () => {
    api.fetchRiderBooking.mockResolvedValue(data({ booking: null }));
    view();
    expect(await screen.findByText(/booked for you as soon as the order is packed/)).toBeTruthy();
  });

  it("needs a reason, then cancels with the rebook choice", async () => {
    api.fetchRiderBooking.mockResolvedValue(data());
    api.cancelRiderBooking.mockResolvedValue(
      data({ booking: { ...data().booking, cancel_requested: true, can_cancel: false } }),
    );
    const user = userEvent.setup();
    view();
    await user.click(await screen.findByRole("button", { name: "Cancel the rider booking" }));
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByText("Tell us why you are cancelling.")).toBeTruthy();
    expect(api.cancelRiderBooking).not.toHaveBeenCalled();
    await user.type(screen.getByLabelText("Why are you cancelling?"), "customer asked");
    await user.click(screen.getByRole("button", { name: "Cancel booking" }));
    await waitFor(() =>
      expect(api.cancelRiderBooking).toHaveBeenCalledWith(SHIP, "customer asked", true),
    );
    expect(await screen.findByText(/Cancel requested/)).toBeTruthy();
  });

  it("offers no cancel once the rider has the parcel", async () => {
    api.fetchRiderBooking.mockResolvedValue(
      data({ booking: { ...data().booking, status: "picked_up", can_cancel: false } }),
    );
    view();
    await screen.findByText(/Parcel picked up/);
    expect(screen.queryByRole("button", { name: "Cancel the rider booking" })).toBeNull();
  });
});
