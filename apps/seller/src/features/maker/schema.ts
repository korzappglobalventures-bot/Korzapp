import { z } from "zod";

export const MAKER_METHODS = ["field_visit", "video_call", "sample_review"] as const;
export type MakerMethod = (typeof MAKER_METHODS)[number];

/** api.my_maker_verification and the request RPC's answer (migration 0105). The reason is the reviewer's, shown to the seller on purpose. */
export const makerStatusSchema = z.object({
  seller_id: z.string(),
  state: z.enum(["not_requested", "pending", "verified", "expired", "rejected", "revoked"]),
  expiring: z.boolean(),
  badge_valid_to: z.string().nullable(),
  renewal_window_days: z.number().nullable(),
  open_request: z
    .object({ id: z.string(), method: z.string(), requested_at: z.string() })
    .nullable(),
  last_decision: z
    .object({
      status: z.string(),
      reason: z.string().nullable(),
      badge_valid_to: z.string().nullable(),
      decided_at: z.string().nullable(),
    })
    .nullable(),
  can_request: z.boolean(),
});

export type MakerStatus = z.infer<typeof makerStatusSchema>;

export type WorkshopLocation = { lat: number; lng: number; accuracy_m: number };
