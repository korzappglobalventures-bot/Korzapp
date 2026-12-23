// Audit pass 2 (2026-12-23): screens and states the baseline missed. One file per area.
import type { AuditEntry } from "../manifest";
import { ENTRIES as ADMIN_NEW } from "./admin-new";
import { ENTRIES as ADMIN_STATES_A } from "./admin-states-a";
import { ENTRIES as ADMIN_STATES_B } from "./admin-states-b";
import { ENTRIES as LOADING } from "./loading";
import { ENTRIES as SELLER_SCREENS } from "./seller-screens";

export const PASS2: AuditEntry[] = [
  ...SELLER_SCREENS,
  ...ADMIN_NEW,
  ...ADMIN_STATES_A,
  ...ADMIN_STATES_B,
  ...LOADING,
];
