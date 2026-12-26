import { z } from "zod";
import { supabase } from "../../lib/supabase";

export class HolidayApiError extends Error {}

/** Migration 0233: the shop's own holiday row, or null when none was ever set. */
export const holidaySchema = z
  .object({
    from_day: z.string(),
    to_day: z.string(),
    message: z.string().nullable(),
    ended: z.boolean(),
    active: z.boolean(),
    upcoming: z.boolean(),
    over: z.boolean(),
  })
  .nullable();
export type Holiday = z.infer<typeof holidaySchema>;

export async function fetchHoliday(): Promise<Holiday> {
  const { data, error } = await supabase.schema("api").rpc("seller_get_holiday", {});
  if (error) throw new HolidayApiError(error.message);
  return holidaySchema.parse(data);
}

export async function setHoliday(a: {
  from: string;
  to: string;
  message: string;
  idempotencyKey: string;
}): Promise<void> {
  const { error } = await supabase.schema("api").rpc("seller_set_holiday", {
    p_from_day: a.from,
    p_to_day: a.to,
    p_message: a.message.trim() === "" ? null : a.message,
    p_idempotency_key: a.idempotencyKey,
  });
  if (error) throw new HolidayApiError(error.message);
}

export async function endHoliday(idempotencyKey: string): Promise<void> {
  const { error } = await supabase
    .schema("api")
    .rpc("seller_end_holiday", { p_idempotency_key: idempotencyKey });
  if (error) throw new HolidayApiError(error.message);
}
