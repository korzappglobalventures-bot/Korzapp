import type { Locale } from "@korza/i18n";
import { Alert } from "@korza/ui";
import { cookies } from "next/headers";
import { NOTICE_COOKIE, parseNote } from "./guest-merge";
import { dismissMergeNotice } from "./merge-actions";
import { checkoutT } from "./t";

/**
 * Tells the customer what happened to the guest cart after sign-in. Server component: it only reads a cookie, so it
 * must sit behind <Suspense> (it does, inside the cart and checkout bodies). The announcement uses role="status".
 */
export async function MergeNotice({ locale }: { locale: Locale }) {
  const note = parseNote((await cookies()).get(NOTICE_COOKIE)?.value);
  if (!note) return null;
  const t = checkoutT(locale);
  const hasIssues = note.capped.length > 0 || note.dropped.length > 0;
  return (
    <Alert variant={hasIssues ? "info" : "success"}>
      <p className="font-medium">{t("cart.merge.title")}</p>
      <ul className="mt-1 list-disc pl-5 text-sm">
        {note.added > 0 ? <li>{t("cart.merge.added", { count: note.added })}</li> : null}
        {note.capped.length > 0 ? (
          <li>{t("cart.merge.capped", { titles: note.capped.join(", ") })}</li>
        ) : null}
        {note.dropped.length > 0 ? (
          <li>{t("cart.merge.dropped", { titles: note.dropped.join(", ") })}</li>
        ) : null}
      </ul>
      <form action={dismissMergeNotice} className="mt-2">
        <button
          type="submit"
          className="inline-flex min-h-11 items-center px-2 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("cart.merge.dismiss")}
        </button>
      </form>
    </Alert>
  );
}
