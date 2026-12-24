import { adminBase, orderDetail, ORDER_A } from "./fixtures-admin-core";
import { failWith, type MockFixture } from "./mock-backend";

// Fake answers for the wave 3 admin operations desks (order overrides 0240, config desk, KYC ticks, field visits, synonym restore).
// Shapes follow the zod parsers in apps/admin/src/features/<x>. Never a real database (see mock-backend.ts).

export const wave3Base: Record<string, MockFixture> = { ...adminBase };
export { ORDER_A, orderDetail, failWith };

const SHIP_A = "00000000-0000-4000-8000-000000040001";

export const overrideOptions = (over: Record<string, unknown> = {}) => ({
  order_id: ORDER_A,
  status: "confirmed",
  payment_method: "cod",
  can_force_cancel: true,
  cancel_block: null,
  can_fix_address: true,
  address_block: null,
  shipments: [
    {
      shipment_id: SHIP_A,
      delivery_mode: "SELF",
      status: "confirmed",
      can_change_mode: true,
      mode_block: null,
      allowed_modes: ["PICKUP"],
    },
  ],
  history: [
    {
      id: 7,
      action: "orders.override.fix_address",
      reason: "customer gave the wrong street",
      at: "2026-12-10T10:00:00Z",
      by_me: true,
      before: null,
      after: null,
    },
  ],
  ...over,
});
