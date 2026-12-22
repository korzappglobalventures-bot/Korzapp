import type { Locale } from "@korza/i18n";
import { ShoppingCart } from "@korza/ui";
import Link from "next/link";
import { createClient } from "../../lib/supabase/server";
import { catalogT } from "../catalog/catalog-t";
import { localePath } from "../catalog/paths";
import { getCartItemCount, getGuestCartItemCount } from "./api";

const linkClass =
  "inline-flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-md bg-primary px-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary-hover sm:px-3";

/** Plain link used as the Suspense fallback and when the cart is empty or the count is unavailable. */
export function CartLinkPlain({ locale }: { locale: Locale }) {
  const t = catalogT(locale);
  return (
    <Link href={localePath(locale, "/cart")} className={linkClass}>
      <ShoppingCart aria-hidden="true" className="size-5" />
      <span className="sr-only sm:not-sr-only">{t("nav.cart")}</span>
    </Link>
  );
}

/** Header cart link with the item count (account cart, or the guest cart when signed out). Behind <Suspense>. */
export async function CartLink({ locale }: { locale: Locale }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const count = data?.claims ? await getCartItemCount() : await getGuestCartItemCount();
  if (!count) return <CartLinkPlain locale={locale} />;
  const t = catalogT(locale);
  return (
    <Link href={localePath(locale, "/cart")} className={linkClass}>
      <ShoppingCart aria-hidden="true" className="size-5" />
      {/* Spoken name "Cart, 2 items" starts with the visible word "Cart", so voice users can still say it (WCAG 2.5.3); the
          visible word and badge are hidden from the accessibility tree so the name is read once, not "Cart 2 Cart, 2 items". */}
      <span className="sr-only">{t("nav.cartWithCount", { count })}</span>
      <span aria-hidden="true" className="hidden sm:inline">
        {t("nav.cart")}
      </span>
      <span
        aria-hidden="true"
        className="rounded-full bg-primary-foreground px-2 text-sm font-bold text-primary tabular-nums"
      >
        {count}
      </span>
    </Link>
  );
}
