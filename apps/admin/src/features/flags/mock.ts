// UI-ONLY MOCK DATA — wire to RPC later
//
// Grounding (no invented business values):
// - The row shape mirrors platform.feature_flag exactly (docs/DBSCHEMA.md section 21.2): key,
//   description, kind (CHECK 'release'|'kill_switch'|'experiment'), enabled, rollout_pct,
//   allow_user_ids/allow_seller_ids (shown here only as a count), updated_by, updated_at, version.
// - `cod.disabled` and `hyperlocal.disabled` are two of the real seeded kill switches (same
//   section, "Seeded off in section 25.6"); the task's launch checklist also asks for a
//   per-seller COD switch, delivery-mode switches, coupons, a category-gate override, a sale
//   waiting room and a maintenance banner, none of which are seeded yet. A flag's `key` is a
//   naming choice, not a numeric business value like a commission rate or a cap, so choosing a
//   plausible key for each requested switch is not "inventing a business value" — it is marked
//   below wherever it is not one of the two real seeded keys.

export type FeatureFlagKind = "release" | "kill_switch" | "experiment";

export interface FeatureFlag {
  key: string;
  description: string;
  kind: FeatureFlagKind;
  enabled: boolean;
  rolloutPct: number;
  allowSellerCount: number;
  updatedBy: string;
  updatedAt: string;
  version: number;
}

const DAY = 86_400_000;
// Anchored to the real clock at module load, not a fixed calendar date (same convention as the
// other Batch 9/10 mock files).
const BASE_NOW = Date.now();
const iso = (offsetMs: number) => new Date(BASE_NOW + offsetMs).toISOString();

export const INITIAL_FLAGS: FeatureFlag[] = [
  {
    key: "cod.disabled",
    description:
      "Stops Cash on Delivery for every seller and category platform-wide. Orders already placed as COD are not affected.",
    kind: "kill_switch",
    enabled: false,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-40 * DAY),
    version: 1,
  },
  {
    key: "cod.per_seller_override",
    description:
      "Lets ops pause Cash on Delivery for one specific seller without touching the rest of the platform.",
    kind: "kill_switch",
    enabled: false,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-12 * DAY),
    version: 1,
  },
  {
    key: "self_delivery.disabled",
    description:
      "Stops sellers from offering SELF-mode delivery; affected orders fall back to another delivery mode the seller has configured.",
    kind: "kill_switch",
    enabled: false,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-60 * DAY),
    version: 1,
  },
  {
    key: "hyperlocal.porter.disabled",
    description:
      "Stops new hyperlocal bookings through the Porter integration; Shadowfax bookings are not affected.",
    kind: "kill_switch",
    enabled: false,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-25 * DAY),
    version: 1,
  },
  {
    key: "hyperlocal.shadowfax.disabled",
    description:
      "Stops new hyperlocal bookings through the Shadowfax integration; Porter bookings are not affected.",
    kind: "kill_switch",
    enabled: true,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-2 * DAY),
    version: 2,
  },
  {
    key: "coupons.disabled",
    description:
      "Stops any coupon code from applying at checkout platform-wide, even an already-shared code.",
    kind: "kill_switch",
    enabled: false,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-50 * DAY),
    version: 1,
  },
  {
    key: "catalog.category_gate_override",
    description:
      "Emergency override that gates every category at once, on top of each category's own gate on the Category Waves desk.",
    kind: "kill_switch",
    enabled: false,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-45 * DAY),
    version: 1,
  },
  {
    key: "sales.waiting_room",
    description:
      "Shows the sale waiting-room queue page to a rising share of customers ahead of a high-traffic sale event.",
    kind: "release",
    enabled: true,
    rolloutPct: 25,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-1 * DAY),
    version: 3,
  },
  {
    key: "platform.maintenance_banner",
    description:
      "Shows a site-wide banner warning customers and sellers of a planned maintenance window.",
    kind: "release",
    enabled: false,
    rolloutPct: 100,
    allowSellerCount: 0,
    updatedBy: "You (Admin)",
    updatedAt: iso(-90 * DAY),
    version: 1,
  },
];

export function listFlags(): FeatureFlag[] {
  return structuredClone(INITIAL_FLAGS);
}
