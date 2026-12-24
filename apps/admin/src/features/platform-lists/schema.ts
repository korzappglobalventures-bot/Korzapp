import { z } from "zod";

/** api.admin_holidays_list (migration 0255). */
export const holidaysSchema = z.object({
  limit: z.number(),
  items: z.array(
    z.object({
      id: z.string(),
      on_date: z.string(),
      name: z.string(),
      note: z.string().nullable(),
      by_you: z.boolean(),
    }),
  ),
});
export type Holiday = z.infer<typeof holidaysSchema>["items"][number];

/** api.admin_fee_bands_list (migration 0255). */
export const feeBandsSchema = z.object({
  limit: z.number(),
  items: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      min_paise: z.number(),
      max_paise: z.number().nullable(),
      fee_paise: z.number(),
      note: z.string().nullable(),
      by_you: z.boolean(),
    }),
  ),
});
export type FeeBand = z.infer<typeof feeBandsSchema>["items"][number];
