import { z } from "zod";

export const WINDOWS = ["24h", "7d", "30d"] as const;
export type Window = (typeof WINDOWS)[number];
export const STATUSES = ["dead", "queued", "sending", "sent", "suppressed"] as const;
export type Status = (typeof STATUSES)[number];
export const CHANNELS = ["whatsapp", "sms", "email"] as const;

/** api.admin_notify_overview (0153): counts only, no message text and no recipient. */
export const overviewSchema = z.object({
  window: z.string(),
  queue: z.object({
    queued: z.number(),
    sending: z.number(),
    overdue: z.number(),
    oldest_wait_seconds: z.number(),
  }),
  gates: z.object({
    send_enabled: z.boolean(),
    kill_switch_on: z.boolean(),
    marketing_off: z.boolean(),
    providers: z.record(z.string(), z.string().nullable()),
  }),
  jobs: z.record(z.string(), z.number()),
  dead: z.object({ count: z.number() }),
  suppressed_by_reason: z.array(z.object({ reason: z.string().nullable(), count: z.number() })),
  by_template: z.array(
    z.object({
      template: z.string(),
      channel: z.string(),
      sent: z.number(),
      failed: z.number(),
      suppressed: z.number(),
    }),
  ),
});
export type Overview = z.infer<typeof overviewSchema>;

/** One job. The recipient is already masked by the server ("user ...1234"). */
export const jobSchema = z.object({
  id: z.number(),
  created_at: z.string(),
  template: z.string(),
  channel: z.string(),
  category: z.string().nullable().optional(),
  event_type: z.string().nullable().optional(),
  status: z.string(),
  attempts: z.number(),
  failure_code: z.string().nullable(),
  reason: z.string().nullable(),
  run_after: z.string().nullable().optional(),
  fallback: z.boolean(),
  recipient: z.string(),
});
export type Job = z.infer<typeof jobSchema>;

export const jobsPageSchema = z.object({
  items: z.array(jobSchema),
  next: z.number().nullable(),
});
export type JobsPage = z.infer<typeof jobsPageSchema>;
