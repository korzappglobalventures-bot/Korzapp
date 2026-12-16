import { supabase } from "../../lib/supabase";
import {
  jobsPageSchema,
  overviewSchema,
  type JobsPage,
  type Overview,
  type Status,
  type Window,
} from "./schema";

export const JOBS_PAGE_SIZE = 50;

/** PostgREST errors carry the machine code in `message` ("forbidden", "invalid_input"). */
export class NotifyApiError extends Error {}

async function call(name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await supabase.schema("api").rpc(name, args);
  if (error) throw new NotifyApiError(error.message);
  return data;
}

export const fetchOverview = async (window: Window): Promise<Overview> =>
  overviewSchema.parse(await call("admin_notify_overview", { p_window: window }));

export const fetchJobs = async (
  status: Status,
  template: string | null,
  after: number | null,
): Promise<JobsPage> =>
  jobsPageSchema.parse(
    await call("admin_notify_jobs", {
      p_status: status,
      p_template: template,
      p_limit: JOBS_PAGE_SIZE,
      p_after: after,
    }),
  );
