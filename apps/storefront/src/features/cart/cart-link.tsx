import type { Locale } from "@korza/i18n";
import { ShoppingCart } from "@korza/ui";
import Link from "next/link";
import { createClient } from "../../lib/supabase/server";
import { catalogT } from "../catalog/catalog-t";
import { localePath } from "../catalog/paths";
import { getCartItemCount, getGuestCartItemCount } from "./api";

const linkClass = "inline-flex min-h-11 items-center gap-1.5 px-2 underline underline-offset-4";

/** Plain link used as the Suspense fallback and when the cart is empty or the count is unavailable. */
export function CartLinkPlain({ locale }: { locale: Locale }) {
  const t = catalogT(locale);
  return (
    <Link href={localePath(locale, "/cart")} className={linkClass}>
      <ShoppingCart aria-hidden="true" className="size-4" />
      {t("nav.cart")}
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
    <Link
      href={localePath(locale, "/cart")}
      aria-label={t("nav.cartWithCount", { count })}
      className={linkClass}
    >
      <ShoppingCart aria-hidden="true" className="size-4" />
      {t("nav.cart")}
      <span className="rounded-full bg-primary px-2 text-sm font-semibold text-primary-foreground tabular-nums">
        {count}
      </span>
    </Link>
  );
}
