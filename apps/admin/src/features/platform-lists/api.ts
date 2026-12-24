import { supabase } from "../../lib/supabase";
import { feeBandsSchema, holidaysSchema } from "./schema";

export class PlatformListsApiError extends Error {}

const rpc = async (name: string, args?: Record<string, unknown>): Promise<unknown> => {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new PlatformListsApiError(error.message);
  return data;
};

export const fetchHolidays = async () => holidaysSchema.parse(await rpc("admin_holidays_list"));
export const saveHoliday = (a: { id: string | null; onDate: string; name: string; note: string }) =>
  rpc("admin_holiday_save", {
    p_id: a.id,
    p_on_date: a.onDate,
    p_name: a.name.trim(),
    p_note: a.note.trim() || null,
  });
export const deleteHoliday = (a: { id: string; reason: string }) =>
  rpc("admin_holiday_delete", { p_id: a.id, p_reason: a.reason.trim() });

export const fetchFeeBands = async () => feeBandsSchema.parse(await rpc("admin_fee_bands_list"));
export const saveFeeBand = (a: {
  id: string | null;
  name: string;
  minPaise: number;
  maxPaise: number | null;
  feePaise: number;
  note: string;
}) =>
  rpc("admin_fee_band_save", {
    p_id: a.id,
    p_name: a.name.trim(),
    p_min_paise: a.minPaise,
    p_max_paise: a.maxPaise,
    p_fee_paise: a.feePaise,
    p_note: a.note.trim() || null,
  });
export const deleteFeeBand = (a: { id: string; reason: string }) =>
  rpc("admin_fee_band_delete", { p_id: a.id, p_reason: a.reason.trim() });
