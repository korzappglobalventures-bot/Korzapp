// UI-ONLY MOCK DATA — wire to RPC later
//
// Vocabulary grounded in the real, already-built schema (no invented business values):
// - `wave` is catalog.category's real `between 1 and 3` CHECK (docs/DBSCHEMA.md section 7).
//   The PRD's own "Phase key" (docs/03-PRD.md line 176) names the rollout tiers in order:
//   Launch -> Wave 1 -> Wave 2 -> All-India -> Later. This screen labels the three real `wave`
//   values with that same, already-documented vocabulary in sequence (wave 1 = "Launch", wave 2 =
//   "Wave 1", wave 3 = "Wave 2") rather than inventing new tier names.
// - "All-India" itself is NOT a category.wave value — the PRD describes it as a platform-wide
//   phase gated on the courier aggregator and Segment A sellers shipping out of state (PRD lines
//   280, 421, 676), orthogonal to any one category. `allIndiaReady` here is a clearly mock-only,
//   UI-level readiness marker (not a schema column) standing in for "this category's typical
//   products are not restricted and are not perishables-only", which the PRD lists as the two
//   reasons a product never leaves the launch city by courier (PRD line 421).
// - `requiredLicences` and `blockedClaims` reuse the same, already-established vocabulary as
//   ../catalog-governance/mock.ts (fssai, bis, legal_metrology, cosmetics_licence; gi_tag,
//   handloom, handmade) — duplicated locally per this project's per-feature mock convention, not
//   imported, so this feature never depends on catalog-governance/*.
// - `active` mirrors catalog.category.active; "gated" is this screen's display name for a
//   category that has been taken off active (there is no separate "gated" column).

export type CategoryWave = 1 | 2 | 3;
export type WaveGateStatus = "active" | "gated";

export interface LicenceChecklistEntry {
  id: string;
  licence: string;
  sellerName: string;
  status: "verified" | "pending" | "missing";
}

export type WaveHistoryKind = "gated" | "enabled" | "licences_updated" | "claims_updated";

export interface WaveHistoryEntry {
  id: string;
  kind: WaveHistoryKind;
  note: string;
  by: string;
  at: string;
}

export interface CategoryWaveRow {
  id: string;
  name: string;
  wave: CategoryWave;
  allIndiaReady: boolean;
  status: WaveGateStatus;
  restricted: boolean;
  requiredLicences: string[];
  blockedClaims: string[];
  compliantSellers: number;
  totalSellers: number;
  licenceChecklist: LicenceChecklistEntry[];
  history: WaveHistoryEntry[];
}

const iso = (daysFromNow: number) =>
  new Date(Date.parse("2026-12-14T09:00:00Z") + daysFromNow * 86_400_000).toISOString();

export const INITIAL_CATEGORY_WAVES: CategoryWaveRow[] = [
  {
    id: "cw-groceries",
    name: "Groceries",
    wave: 1,
    allIndiaReady: false,
    status: "active",
    restricted: false,
    requiredLicences: [],
    blockedClaims: [],
    compliantSellers: 18,
    totalSellers: 18,
    licenceChecklist: [],
    history: [
      {
        id: "h-0001",
        kind: "enabled",
        note: "Launch category, enabled for the first cohort.",
        by: "Priya Nair",
        at: iso(-300),
      },
    ],
  },
  {
    id: "cw-groceries-packaged",
    name: "Packaged foods",
    wave: 1,
    allIndiaReady: true,
    status: "active",
    restricted: false,
    requiredLicences: ["fssai"],
    blockedClaims: [],
    compliantSellers: 10,
    totalSellers: 12,
    licenceChecklist: [
      { id: "l-0001", licence: "fssai", sellerName: "Anand Kirana Store", status: "verified" },
      { id: "l-0002", licence: "fssai", sellerName: "Spice Route Foods", status: "verified" },
      { id: "l-0003", licence: "fssai", sellerName: "Little Looms", status: "pending" },
    ],
    history: [
      {
        id: "h-0002",
        kind: "enabled",
        note: "Launch category, enabled for the first cohort.",
        by: "Priya Nair",
        at: iso(-300),
      },
    ],
  },
  {
    id: "cw-electronics",
    name: "Electronics",
    wave: 1,
    allIndiaReady: true,
    status: "active",
    restricted: false,
    requiredLicences: [],
    blockedClaims: [],
    compliantSellers: 9,
    totalSellers: 9,
    licenceChecklist: [],
    history: [
      {
        id: "h-0003",
        kind: "enabled",
        note: "Launch category, enabled for the first cohort.",
        by: "Priya Nair",
        at: iso(-300),
      },
    ],
  },
  {
    id: "cw-electronics-audio",
    name: "Audio and earbuds",
    wave: 2,
    allIndiaReady: true,
    status: "active",
    restricted: false,
    requiredLicences: ["bis"],
    blockedClaims: [],
    compliantSellers: 5,
    totalSellers: 6,
    licenceChecklist: [
      { id: "l-0004", licence: "bis", sellerName: "Modern Electronics", status: "verified" },
      { id: "l-0005", licence: "bis", sellerName: "Sunrise Leather Works", status: "missing" },
    ],
    history: [
      {
        id: "h-0004",
        kind: "enabled",
        note: "Moved into Wave 1 once BIS certification checks were ready.",
        by: "Arjun Mehta",
        at: iso(-120),
      },
    ],
  },
  {
    id: "cw-handmade",
    name: "Handmade and crafts",
    wave: 1,
    allIndiaReady: true,
    status: "active",
    restricted: false,
    requiredLicences: [],
    blockedClaims: [],
    compliantSellers: 14,
    totalSellers: 14,
    licenceChecklist: [],
    history: [
      {
        id: "h-0005",
        kind: "enabled",
        note: "Launch category, enabled for the first cohort.",
        by: "Priya Nair",
        at: iso(-300),
      },
    ],
  },
  {
    id: "cw-handmade-textiles",
    name: "Handloom textiles",
    wave: 1,
    allIndiaReady: false,
    status: "active",
    restricted: true,
    requiredLicences: [],
    blockedClaims: ["gi_tag", "handloom", "handmade"],
    compliantSellers: 6,
    totalSellers: 6,
    licenceChecklist: [],
    history: [
      {
        id: "h-0006",
        kind: "enabled",
        note: "Launch category; restricted for unverified handloom and GI tag claims.",
        by: "Priya Nair",
        at: iso(-300),
      },
      {
        id: "h-0007",
        kind: "claims_updated",
        note: 'Added "handmade" to the blocked-claim list after a seller audit.',
        by: "You (Admin)",
        at: iso(-40),
      },
    ],
  },
  {
    id: "cw-apparel",
    name: "Apparel",
    wave: 2,
    allIndiaReady: true,
    status: "active",
    restricted: false,
    requiredLicences: ["legal_metrology"],
    blockedClaims: [],
    compliantSellers: 7,
    totalSellers: 8,
    licenceChecklist: [
      { id: "l-0006", licence: "legal_metrology", sellerName: "Thar Textiles", status: "verified" },
      {
        id: "l-0007",
        licence: "legal_metrology",
        sellerName: "Desert Rose Cosmetics",
        status: "pending",
      },
    ],
    history: [
      {
        id: "h-0008",
        kind: "enabled",
        note: "Moved into Wave 1 with Legal Metrology declaration checks in place.",
        by: "Arjun Mehta",
        at: iso(-100),
      },
    ],
  },
  {
    id: "cw-cosmetics",
    name: "Cosmetics and personal care",
    wave: 3,
    allIndiaReady: false,
    status: "gated",
    restricted: true,
    requiredLicences: ["bis", "cosmetics_licence"],
    blockedClaims: ["medical_claim"],
    compliantSellers: 1,
    totalSellers: 4,
    licenceChecklist: [
      {
        id: "l-0008",
        licence: "cosmetics_licence",
        sellerName: "Desert Rose Cosmetics",
        status: "pending",
      },
      { id: "l-0009", licence: "bis", sellerName: "Desert Rose Cosmetics", status: "missing" },
    ],
    history: [
      {
        id: "h-0009",
        kind: "gated",
        note: "Gated for Wave 2 until a majority of sellers hold a verified cosmetics licence.",
        by: "You (Admin)",
        at: iso(-20),
      },
    ],
  },
  {
    id: "cw-toys",
    name: "Toys and games",
    wave: 2,
    allIndiaReady: true,
    status: "gated",
    restricted: false,
    requiredLicences: ["bis"],
    blockedClaims: [],
    compliantSellers: 0,
    totalSellers: 2,
    licenceChecklist: [
      { id: "l-0010", licence: "bis", sellerName: "Golden Thread Embroidery", status: "missing" },
    ],
    history: [
      {
        id: "h-0010",
        kind: "gated",
        note: "Gated pending BIS toy-safety certification from onboarding sellers.",
        by: "Priya Nair",
        at: iso(-10),
      },
    ],
  },
  {
    id: "cw-furniture",
    name: "Furniture",
    wave: 3,
    allIndiaReady: false,
    status: "active",
    restricted: false,
    requiredLicences: [],
    blockedClaims: [],
    compliantSellers: 3,
    totalSellers: 3,
    licenceChecklist: [],
    history: [
      {
        id: "h-0011",
        kind: "enabled",
        note: "Enabled for Wave 2 as an oversized-item pilot.",
        by: "Arjun Mehta",
        at: iso(-5),
      },
    ],
  },
];

export function getMockCategoryWave(id: string): CategoryWaveRow | null {
  const found = INITIAL_CATEGORY_WAVES.find((c) => c.id === id);
  return found ? structuredClone(found) : null;
}

export type CategoryWaveFilter = CategoryWave | "all_india" | undefined;

export function listCategoryWaves(
  filter: CategoryWaveFilter,
  offset: number,
  limit: number,
): { items: CategoryWaveRow[]; total: number } {
  const filtered = INITIAL_CATEGORY_WAVES.filter((r) =>
    filter === undefined ? true : filter === "all_india" ? r.allIndiaReady : r.wave === filter,
  );
  return { items: filtered.slice(offset, offset + limit), total: filtered.length };
}
