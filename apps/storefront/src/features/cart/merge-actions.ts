"use server";

import { cookies } from "next/headers";
import { NOTICE_COOKIE } from "./guest-merge";

/** "Dismiss" on the merge notice: forget it. A cookie change re-renders the page without it. */
export async function dismissMergeNotice(): Promise<void> {
  (await cookies()).delete(NOTICE_COOKIE);
}
