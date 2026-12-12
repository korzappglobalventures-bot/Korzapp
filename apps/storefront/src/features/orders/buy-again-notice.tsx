import type { Locale } from "@korza/i18n";
import { Alert } from "@korza/ui";
import { cookies } from "next/headers";
import { dismissBuyAgainNote } from "./buy-again";
import { BUY_AGAIN_COOKIE, parseBuyAgainNote } from "./buy-again-core";
import { ordersT } from "./orders-t";

/**
 * Tells the customer what "Buy again" did: what went into the cart and, by name with a reason, what did not.
 * Server component that only reads a cookie, so it sits behind <Suspense> (inside the cart body).
 */
export async function BuyAgainNotice({ locale }: { locale: Locale }) {
  const note = parseBuyAgainNote((await cookies()).get(BUY_AGAIN_COOKIE)?.value);
  if (!note) return null;
  const t = ordersT(locale);
  const reason = (r: string) => (t as unknown as (k: string) => string)(`buyAgain.reason.${r}`);
  const problems =
    note.skipped.length > 0 || note.capped.length > 0 || note.priceChanged.length > 0;
  return (
    <Alert variant={note.added === 0 ? "error" : problems ? "info" : "success"}>
      <p className="font-medium">
        {note.added > 0
          ? t(note.source === "wishlist" ? "buyAgain.addedWishlist" : "buyAgain.added", {
              count: note.added,
            })
          : t(note.source === "wishlist" ? "buyAgain.noneWishlist" : "buyAgain.none")}
      </p>
      {note.skipped.length > 0 ? (
        <div className="mt-1 text-sm">
          <p>{t("buyAgain.skippedHeading")}</p>
          <ul className="list-disc pl-5">
            {note.skipped.map((s, n) => (
              <li key={n}>
                {t("buyAgain.skippedLine", { title: s.title, reason: reason(s.reason) })}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {note.capped.length > 0 ? (
        <p className="mt-1 text-sm">{t("buyAgain.capped", { titles: note.capped.join(", ") })}</p>
      ) : null}
      {note.priceChanged.length > 0 ? (
        <p className="mt-1 text-sm">
          {t(
            note.source === "wishlist" ? "buyAgain.priceChangedWishlist" : "buyAgain.priceChanged",
            {
              titles: note.priceChanged.join(", "),
            },
          )}
        </p>
      ) : null}
      <form action={dismissBuyAgainNote} className="mt-2">
        <button
          type="submit"
          className="inline-flex min-h-11 items-center px-2 text-sm underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {t("buyAgain.dismiss")}
        </button>
      </form>
    </Alert>
  );
}
