// Seller store profile: form validation and the patch sent to api.update_store_profile (migration 0043, DBSCHEMA C-36).
// The limits mirror the database (parties.seller_profile checks and the RPC); the server stays the authority.
// Error messages are i18n KEYS (namespace "store", under "errors."), never sentences: the screen translates them.
import { z } from "zod";
import { isIndianMobile, toE164India, toNationalDigits } from "./phone";

export const STORE_LIMITS = {
  nameMin: 3,
  nameMax: 60,
  descriptionMax: 300,
  storyMax: 2000,
  grievanceNameMax: 120,
  emailMax: 254,
} as const;

// Same shape the database accepts: something@something.tld, no spaces.
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const storeFormSchema = z.object({
  display_name: z
    .string()
    .trim()
    .min(STORE_LIMITS.nameMin, "nameLength")
    .max(STORE_LIMITS.nameMax, "nameLength"),
  description: z.string().trim().max(STORE_LIMITS.descriptionMax, "descriptionTooLong"),
  maker_story: z.string().trim().max(STORE_LIMITS.storyMax, "storyTooLong"),
  grievance_name: z.string().trim().max(STORE_LIMITS.grievanceNameMax, "grievanceNameTooLong"),
  // ten national digits, or empty (optional)
  grievance_phone: z
    .string()
    .trim()
    .refine((v) => v === "" || isIndianMobile(toNationalDigits(v)), "phoneInvalid"),
  grievance_email: z
    .string()
    .trim()
    .min(1, "emailRequired")
    .max(STORE_LIMITS.emailMax, "emailInvalid")
    .regex(EMAIL, "emailInvalid"),
});

export type StoreFormValues = z.infer<typeof storeFormSchema>;

/** The fields of the server's store object the form edits (api.get_my_store). */
export interface StoreFormSource {
  display_name: string;
  description: string | null;
  maker_story: string | null;
  logo_path: string | null;
  grievance: { name: string | null; phone: string | null; email: string | null };
}

/** Form values for a store as the server returns it (nulls become empty strings, +91 is dropped). */
export function storeFormDefaults(store: StoreFormSource): StoreFormValues {
  return {
    display_name: store.display_name,
    description: store.description ?? "",
    maker_story: store.maker_story ?? "",
    grievance_name: store.grievance.name ?? "",
    grievance_phone: store.grievance.phone ? toNationalDigits(store.grievance.phone) : "",
    grievance_email: store.grievance.email ?? "",
  };
}

export type StorePatch = Partial<
  Record<
    | "display_name"
    | "description"
    | "maker_story"
    | "logo_path"
    | "grievance_name"
    | "grievance_phone"
    | "grievance_email",
    string | null
  >
>;

/**
 * Only the fields that changed, in the shape api.update_store_profile expects: blank optional fields
 * become null (cleared), the phone becomes +91XXXXXXXXXX. `logo` is undefined (unchanged), null
 * (remove) or the new storage path. An empty result means there is nothing to save.
 */
export function buildStorePatch(
  store: StoreFormSource,
  values: StoreFormValues,
  logo: string | null | undefined,
): StorePatch {
  const before = storeFormDefaults(store);
  const patch: StorePatch = {};
  const text = (v: string) => (v.trim() === "" ? null : v.trim());
  if (values.display_name.trim() !== before.display_name)
    patch.display_name = values.display_name.trim();
  if (values.description.trim() !== before.description)
    patch.description = text(values.description);
  if (values.maker_story.trim() !== before.maker_story)
    patch.maker_story = text(values.maker_story);
  if (values.grievance_name.trim() !== before.grievance_name)
    patch.grievance_name = text(values.grievance_name);
  const phone = toNationalDigits(values.grievance_phone);
  if (phone !== before.grievance_phone)
    patch.grievance_phone = phone === "" ? null : toE164India(phone);
  if (values.grievance_email.trim() !== before.grievance_email)
    patch.grievance_email = values.grievance_email.trim();
  if (logo !== undefined && logo !== store.logo_path) patch.logo_path = logo;
  return patch;
}
