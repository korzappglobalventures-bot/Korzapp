import { z } from "zod";
import { supabase } from "../../lib/supabase";

/** api.field_agent_sellers / api.field_agent_seller (migration 0271, DBSCHEMA C-271): id, name, city and status only. */
export const fieldSellerSchema = z.object({
  seller_id: z.string(),
  display_name: z.string(),
  city: z.string().nullable(),
  status: z.string(),
});
const cursorSchema = z.object({ name: z.string(), id: z.string() });
const pageSchema = z.object({ items: z.array(fieldSellerSchema), next: cursorSchema.nullable() });

export type FieldSeller = z.infer<typeof fieldSellerSchema>;
export type FieldCursor = z.infer<typeof cursorSchema>;
export const PAGE_SIZE = 25;

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}

export async function fetchFieldSellers(query: string, after: FieldCursor | null) {
  return pageSchema.parse(
    await call("field_agent_sellers", {
      p_limit: PAGE_SIZE,
      p_after: after,
      p_query: query.trim() === "" ? null : query.trim(),
    }),
  );
}

export async function fetchFieldSeller(sellerId: string): Promise<FieldSeller> {
  return fieldSellerSchema.parse(await call("field_agent_seller", { p_seller_id: sellerId }));
}
