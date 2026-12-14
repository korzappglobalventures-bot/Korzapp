import { z } from "zod";

/** api.maker_verification_queue (migration 0105): no photo path, no coordinates. */
export const makerItemSchema = z.object({
  id: z.string(),
  seller_id: z.string(),
  shop: z.string(),
  method: z.string(),
  status: z.string(),
  requested_at: z.string(),
  photos: z.number(),
  has_location: z.boolean(),
  has_video_link: z.boolean(),
  badge_valid_to: z.string().nullable(),
  version: z.number(),
  can_decide: z.boolean(),
});
export const makerCursorSchema = z.object({ at: z.string(), id: z.string() });
export const makerPageSchema = z.object({
  items: z.array(makerItemSchema),
  next: makerCursorSchema.nullable(),
});

const historySchema = z.object({
  id: z.string(),
  status: z.string(),
  method: z.string(),
  requested_at: z.string(),
  decided_at: z.string().nullable(),
  reason: z.string().nullable(),
  badge_valid_to: z.string().nullable(),
});

/** api.maker_verification_detail. `location` is the seller phone's report and is staff-only; the photo paths are never returned (only a count). */
export const makerDetailSchema = z.object({
  id: z.string(),
  version: z.number(),
  status: z.string(),
  method: z.string(),
  note: z.string().nullable(),
  reason: z.string().nullable(),
  requested_at: z.string(),
  decided_at: z.string().nullable(),
  badge_valid_to: z.string().nullable(),
  seller: z.object({ id: z.string(), shop: z.string(), slug: z.string(), status: z.string() }),
  photos: z.number(),
  location: z
    .object({ lat: z.number(), lng: z.number(), accuracy_m: z.number().nullable().optional() })
    .passthrough()
    .nullable(),
  video_link: z.object({ url: z.string(), host: z.string().nullable() }).nullable(),
  can_decide: z.boolean(),
  can_revoke: z.boolean(),
  history: z.array(historySchema),
});

export type MakerItem = z.infer<typeof makerItemSchema>;
export type MakerCursor = z.infer<typeof makerCursorSchema>;
export type MakerPage = z.infer<typeof makerPageSchema>;
export type MakerDetail = z.infer<typeof makerDetailSchema>;
