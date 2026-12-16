import { isLocale } from "@korza/i18n";
import { notFound, redirect } from "next/navigation";
import { localePath } from "../../../../features/catalog/paths";

type Params = Promise<{ locale: string }>;

// The footer's "Return and refund" link lands here and moves on to the customer's own returns. A signed-out
// visitor is sent to sign in and back by the proxy, which guards /account/* (the same way as /account/wishlist).
export default async function ReturnsRedirect({ params }: { params: Params }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  redirect(localePath(locale, "/account/returns"));
}
