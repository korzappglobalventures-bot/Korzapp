import { defaultLocale, getMessages, isLocale, type Locale } from "@korza/i18n";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { IntlProvider } from "use-intl";

const STORAGE_KEY = "korza.locale";

type LocaleState = { locale: Locale; setLocale: (next: Locale) => void };

const LocaleContext = createContext<LocaleState>({ locale: defaultLocale, setLocale: () => {} });

function readStoredLocale(): Locale {
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return isLocale(stored) ? stored : defaultLocale;
  } catch {
    return defaultLocale;
  }
}

export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(readStoredLocale);
  const messages = useMemo(
    () =>
      getMessages(locale, [
        "auth",
        "account",
        "common",
        "orders",
        "pwa",
        "store",
        "onboarding",
        "products",
        "delivery",
        "fulfilment",
        "earnings",
        "finance",
        "notifications",
        "dashboard",
        "sellerReviews",
        "sellerSupport",
        "sellerReturns",
        "sellerMaker",
        "sellerCommission",
        "sellerCoupons",
        "notifyPrefs",
      ]),
    [locale],
  );

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const value = useMemo<LocaleState>(
    () => ({
      locale,
      setLocale: (next) => {
        try {
          window.localStorage.setItem(STORAGE_KEY, next);
        } catch {
          // Storage unavailable (private mode): the choice lasts for this page load only.
        }
        setLocaleState(next);
      },
    }),
    [locale],
  );

  return (
    <LocaleContext value={value}>
      <IntlProvider locale={locale} messages={messages}>
        {children}
      </IntlProvider>
    </LocaleContext>
  );
}

export function useLocale(): LocaleState {
  return useContext(LocaleContext);
}
