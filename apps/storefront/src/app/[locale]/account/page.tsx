import { getMessages, isLocale, type Locale } from "@korza/i18n";
import { maskIndianMobile } from "@korza/shared";
import { AuthShell } from "@korza/ui";
import { IntlProvider } from "../../../i18n/intl-provider";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AccountView } from "../../../features/auth/account-view";
import { signOut } from "../../../features/auth/actions";
import { createClient } from "../../../lib/supabase/server";

async function AccountBody({ locale }: { locale: Locale }) {
  const supabase = await createClient();
  const { data } = await supabase.auth.getClaims();
  const phone = typeof data?.claims?.phone === "string" ? data.claims.phone : "";
  return (
    <AccountView
      maskedPhone={maskIndianMobile(phone)}
      signOutAction={signOut.bind(null, locale)}
      ordersHref={locale === "hi" ? "/hi/orders" : "/orders"}
    />
  );
}

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const messages = getMessages(locale, ["account", "common"]);
  return (
    <IntlProvider locale={locale} messages={messages}>
      <AuthShell brand={<span className="text-xl font-semibold">{messages.common.brand}</span>}>
        <Suspense fallback={<div className="h-40" aria-hidden="true" />}>
          <AccountBody locale={locale} />
        </Suspense>
      </AuthShell>
    </IntlProvider>
  );
}
