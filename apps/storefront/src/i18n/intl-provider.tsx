"use client";

// Client-side provider with explicit locale and messages. Importing next-intl's provider from a
// client module avoids its server wrapper, which would demand a request config file (and read the
// request) and so break static prerendering of the locale pages.
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";

export function IntlProvider(props: ComponentProps<typeof NextIntlClientProvider>) {
  return <NextIntlClientProvider timeZone="Asia/Kolkata" {...props} />;
}
