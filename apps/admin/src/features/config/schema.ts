import { z } from "zod";

/** Platform config desk (migration 0241, DBSCHEMA C-244). Names only: the server never returns a staff id. */
export const keyInfoSchema = z.object({
  key: z.string(),
  kind: z.enum(["number", "boolean", "text", "list"]),
  value_type: z.string(),
  allowed: z.array(z.string()).nullable(),
  is_prefix: z.boolean(),
});
export type KeyInfo = z.infer<typeof keyInfoSchema>;
export const keysSchema = z.array(keyInfoSchema);

export const rowStatusSchema = z.enum(["in_force", "ended", "not_approved"]);
export type RowStatus = z.infer<typeof rowStatusSchema>;

const rowShape = {
  id: z.number(),
  value: z.unknown(),
  value_type: z.string(),
  status: rowStatusSchema,
  valid_from: z.string(),
  valid_to: z.string().nullable(),
  reason: z.string().nullable(),
  created_at: z.string(),
  created_by_name: z.string(),
  approved_by_name: z.string().nullable(),
};

export const configRowSchema = z.object({
  ...rowShape,
  key: z.string(),
  scope: z.string(),
  known: z.boolean(),
});
export type ConfigRow = z.infer<typeof configRowSchema>;

export const configListSchema = z.object({
  items: z.array(configRowSchema),
  next: z.number().nullable(),
});

export const proposalSchema = z.object({
  id: z.number(),
  key: z.string(),
  action: z.enum(["set", "end"]),
  value: z.unknown(),
  value_type: z.string().nullable(),
  reason: z.string(),
  status: z.enum(["pending", "approved", "rejected", "withdrawn"]),
  proposed_by_name: z.string(),
  proposed_at: z.string(),
  decided_by_name: z.string().nullable(),
  decided_at: z.string().nullable(),
  decision_reason: z.string().nullable(),
  mine: z.boolean(),
  can_decide: z.boolean(),
  can_withdraw: z.boolean(),
  current_value: z.unknown(),
  stale: z.boolean(),
});
export type Proposal = z.infer<typeof proposalSchema>;
export const proposalsSchema = z.object({ items: z.array(proposalSchema) });

export const historySchema = z.object({
  key: z.string(),
  known: z.boolean(),
  rows: z.array(z.object({ ...rowShape, scope: z.string() })),
  proposals: z.array(proposalSchema),
});
export type History = z.infer<typeof historySchema>;
