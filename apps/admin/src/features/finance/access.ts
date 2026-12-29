import { usePermissions } from "../shell/use-nav-access";

// Which permission each Finance tab needs: the keys the tab's read RPCs check with api.has_permission (migrations 0073,
// 0074, 0080, 0183, 0192, 0193, 0197, 0202 to 0205). UX only: the server still refuses every call without them.

export type FinanceTab =
  | "alerts"
  | "settlements"
  | "cod"
  | "deposits"
  | "banks"
  | "refunds"
  | "codrefunds"
  | "held"
  | "linked"
  | "recon"
  | "disputes"
  | "golive"
  | "audit";

/** Tab order on screen. */
export const FINANCE_TABS: readonly FinanceTab[] = [
  "alerts",
  "settlements",
  "cod",
  "deposits",
  "banks",
  "refunds",
  "codrefunds",
  "held",
  "linked",
  "recon",
  "disputes",
  "golive",
  "audit",
];

const SETTLE = ["settlement.prepare", "settlement.approve"];

export const FINANCE_TAB_KEYS: Record<FinanceTab, readonly string[]> = {
  alerts: SETTLE,
  settlements: SETTLE,
  cod: SETTLE,
  deposits: ["deposits.manage", "deposits.refund.approve"],
  banks: SETTLE,
  refunds: SETTLE,
  codrefunds: SETTLE,
  held: SETTLE,
  linked: ["payments.linked_account.manage"],
  recon: SETTLE,
  disputes: SETTLE,
  golive: SETTLE,
  audit: ["audit.view", ...SETTLE, "deposits.manage"],
};

/** The tab a person lands on: the first of these they can open (finance roles: Settlements; ops_admin: Linked accounts). */
const LANDING: readonly FinanceTab[] = [
  "settlements",
  "deposits",
  "linked",
  "audit",
  ...FINANCE_TABS,
];

export const FINANCE_KEYS = [
  "settlement.prepare",
  "settlement.approve",
  "deposits.manage",
  "deposits.refund.approve",
  "payments.linked_account.manage",
  "payments.payout_mode.manage",
  "audit.view",
] as const;

export function useFinanceAccess() {
  const perms = usePermissions(FINANCE_KEYS);
  const canOpen = (tab: FinanceTab) => FINANCE_TAB_KEYS[tab].some(perms.has);
  const tabs = FINANCE_TABS.filter(canOpen);
  return {
    ready: perms.ready,
    has: perms.has,
    canOpen,
    tabs,
    landing: LANDING.find(canOpen) ?? null,
  };
}
