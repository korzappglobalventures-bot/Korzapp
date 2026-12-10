import "server-only";
import type { Locale } from "@korza/i18n";
import { redirect } from "next/navigation";
import { localePath } from "../features/catalog/paths";
import { isAuthError } from "./rpc";

/**
 * Runs a signed-in read; when the RPC says there is no user (session expired between the proxy
 * check and now) sends the visitor to sign in and back to `nextPath`. Other errors propagate to
 * the route error boundary: a failed read must never look like an empty cart or order list.
 */
export async function withSignIn<T>(
  locale: Locale,
  nextPath: string,
  run: () => Promise<T>,
): Promise<T> {
  try {
    return await run();
  } catch (e) {
    if (isAuthError(e)) {
      redirect(
        `${localePath(locale, "/login")}?next=${encodeURIComponent(localePath(locale, nextPath))}`,
      );
    }
    throw e;
  }
}
