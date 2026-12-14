// UI-ONLY MOCK DATA — wire to RPC later
//
// Korza has no analytics/reporting views or RPCs yet (see CLAUDE.md's "Not built" list —
// there is no observability collector and no analytics schema). This file fabricates
// deterministic, labelled-as-placeholder snapshots for the /reports desk so the screen
// can be designed and tested ahead of real data. Delivery modes (SELF, HYPERLOCAL, PICKUP,
// COURIER) are the real values from `logistics.shipment.delivery_mode` / oms transitions
// (docs/DBSCHEMA.md); every other figure here is an illustrative placeholder number, not a
// business value — none of it is a config_value, cap, or rate the client has set.

const BASE_NOW = Date.now();

export type ReportWindow = "last_7d" | "last_30d" | "current_fy";

export const REPORT_WINDOWS: { value: ReportWindow; labelKey: string }[] = [
  { value: "last_7d", labelKey: "window.last7d" },
  { value: "last_30d", labelKey: "window.last30d" },
  { value: "current_fy", labelKey: "window.currentFy" },
];

export type DeliveryMode = "SELF" | "HYPERLOCAL" | "PICKUP" | "COURIER";

export interface DeliveryModeStat {
  mode: DeliveryMode;
  orders: number;
  onTimePct: number;
  avgDeliveryHours: number;
}

export interface FunnelStat {
  placed: number;
  confirmed: number;
  delivered: number;
  cancellationPct: number;
  returnPct: number;
  rtoPct: number;
  gmvPaise: number;
}

export interface SellerSupplyStat {
  activeSellers: number;
  listingsLive: number;
  segmentA: number;
  segmentB: number;
  segmentC: number;
}

export interface ReportSnapshot {
  window: ReportWindow;
  generatedAt: number;
  deliveryByMode: DeliveryModeStat[];
  funnel: FunnelStat;
  sellerSupply: SellerSupplyStat;
}

const SNAPSHOTS: Record<ReportWindow, ReportSnapshot> = {
  last_7d: {
    window: "last_7d",
    generatedAt: BASE_NOW,
    deliveryByMode: [
      { mode: "SELF", orders: 412, onTimePct: 91.4, avgDeliveryHours: 6.2 },
      { mode: "HYPERLOCAL", orders: 88, onTimePct: 86.1, avgDeliveryHours: 3.4 },
      { mode: "PICKUP", orders: 205, onTimePct: 97.8, avgDeliveryHours: 1.1 },
      { mode: "COURIER", orders: 54, onTimePct: 79.2, avgDeliveryHours: 52.0 },
    ],
    funnel: {
      placed: 812,
      confirmed: 771,
      delivered: 702,
      cancellationPct: 5.1,
      returnPct: 3.6,
      rtoPct: 2.2,
      gmvPaise: 184_32000,
    },
    sellerSupply: {
      activeSellers: 146,
      listingsLive: 2_340,
      segmentA: 18,
      segmentB: 61,
      segmentC: 67,
    },
  },
  last_30d: {
    window: "last_30d",
    generatedAt: BASE_NOW,
    deliveryByMode: [
      { mode: "SELF", orders: 1_740, onTimePct: 89.9, avgDeliveryHours: 6.8 },
      { mode: "HYPERLOCAL", orders: 361, onTimePct: 84.7, avgDeliveryHours: 3.6 },
      { mode: "PICKUP", orders: 892, onTimePct: 96.9, avgDeliveryHours: 1.3 },
      { mode: "COURIER", orders: 229, onTimePct: 77.5, avgDeliveryHours: 58.5 },
    ],
    funnel: {
      placed: 3_412,
      confirmed: 3_228,
      delivered: 2_911,
      cancellationPct: 5.4,
      returnPct: 3.9,
      rtoPct: 2.6,
      gmvPaise: 762_41500,
    },
    sellerSupply: {
      activeSellers: 158,
      listingsLive: 2_489,
      segmentA: 20,
      segmentB: 64,
      segmentC: 74,
    },
  },
  current_fy: {
    window: "current_fy",
    generatedAt: BASE_NOW,
    deliveryByMode: [
      { mode: "SELF", orders: 14_205, onTimePct: 88.6, avgDeliveryHours: 7.1 },
      { mode: "HYPERLOCAL", orders: 2_890, onTimePct: 83.2, avgDeliveryHours: 3.9 },
      { mode: "PICKUP", orders: 7_104, onTimePct: 96.2, avgDeliveryHours: 1.4 },
      { mode: "COURIER", orders: 1_876, onTimePct: 75.8, avgDeliveryHours: 61.3 },
    ],
    funnel: {
      placed: 27_950,
      confirmed: 26_312,
      delivered: 23_488,
      cancellationPct: 5.9,
      returnPct: 4.3,
      rtoPct: 2.9,
      gmvPaise: 6_148_72000,
    },
    sellerSupply: {
      activeSellers: 171,
      listingsLive: 2_602,
      segmentA: 22,
      segmentB: 69,
      segmentC: 80,
    },
  },
};

export function getReportSnapshot(window: ReportWindow): ReportSnapshot {
  return SNAPSHOTS[window];
}
