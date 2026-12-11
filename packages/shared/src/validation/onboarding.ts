// Seller onboarding: the "create your store" form (api.create_seller_application, planned for migration 0048; docs/SELLER-ONBOARDING.md).
// Limits mirror parties.seller (slug-able name 3 to 60 characters, a segment A/B/C, a GST state code); the server stays the authority.
// Error messages are i18n KEYS (namespace "onboarding", under "create.errors."), never sentences.
import { z } from "zod";

export const ONBOARDING_LIMITS = { nameMin: 3, nameMax: 60 } as const;

export const TAX_SEGMENTS = ["A", "B", "C"] as const;
export type TaxSegment = (typeof TAX_SEGMENTS)[number];

/** GST state and union-territory codes (two digits) with their English names. Codes are fixed by GSTN; 25 and 28 no longer exist. */
export const GST_STATES = [
  { code: "01", name: "Jammu and Kashmir" },
  { code: "02", name: "Himachal Pradesh" },
  { code: "03", name: "Punjab" },
  { code: "04", name: "Chandigarh" },
  { code: "05", name: "Uttarakhand" },
  { code: "06", name: "Haryana" },
  { code: "07", name: "Delhi" },
  { code: "08", name: "Rajasthan" },
  { code: "09", name: "Uttar Pradesh" },
  { code: "10", name: "Bihar" },
  { code: "11", name: "Sikkim" },
  { code: "12", name: "Arunachal Pradesh" },
  { code: "13", name: "Nagaland" },
  { code: "14", name: "Manipur" },
  { code: "15", name: "Mizoram" },
  { code: "16", name: "Tripura" },
  { code: "17", name: "Meghalaya" },
  { code: "18", name: "Assam" },
  { code: "19", name: "West Bengal" },
  { code: "20", name: "Jharkhand" },
  { code: "21", name: "Odisha" },
  { code: "22", name: "Chhattisgarh" },
  { code: "23", name: "Madhya Pradesh" },
  { code: "24", name: "Gujarat" },
  { code: "26", name: "Dadra and Nagar Haveli and Daman and Diu" },
  { code: "27", name: "Maharashtra" },
  { code: "29", name: "Karnataka" },
  { code: "30", name: "Goa" },
  { code: "31", name: "Lakshadweep" },
  { code: "32", name: "Kerala" },
  { code: "33", name: "Tamil Nadu" },
  { code: "34", name: "Puducherry" },
  { code: "35", name: "Andaman and Nicobar Islands" },
  { code: "36", name: "Telangana" },
  { code: "37", name: "Andhra Pradesh" },
  { code: "38", name: "Ladakh" },
] as const;

const STATE_CODES: readonly string[] = GST_STATES.map((s) => s.code);

export const createStoreSchema = z.object({
  display_name: z
    .string()
    .trim()
    .min(ONBOARDING_LIMITS.nameMin, "nameLength")
    .max(ONBOARDING_LIMITS.nameMax, "nameLength"),
  // "" is the untouched select; anything not A/B/C is refused with the same message
  tax_segment: z
    .string()
    .refine((v) => (TAX_SEGMENTS as readonly string[]).includes(v), "segmentRequired"),
  home_state_code: z.string().refine((v) => STATE_CODES.includes(v), "stateRequired"),
});

export type CreateStoreValues = z.infer<typeof createStoreSchema>;

export const createStoreDefaults: CreateStoreValues = {
  display_name: "",
  tax_segment: "",
  home_state_code: "",
};
