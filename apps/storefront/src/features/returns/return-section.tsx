import { getMessages, type Locale } from "@korza/i18n";
import { Card } from "@korza/ui";
import Link from "next/link";
import { IntlProvider } from "../../i18n/intl-provider";
import { localePath } from "../catalog/paths";
import { lineState } from "./core";
import { ReturnForm } from "./return-form";
import type { ReturnsT } from "./returns-t";
import type { ReturnEligibility } from "./types";

function formatDate(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    dateStyle: "medium",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

/**
 * "Return or exchange" on the order page. Renders NOTHING when returns are off (the API says enabled=false), when the read failed, or when no
 * shipment has been delivered. Each delivered shipment shows its lines with the plain-words reason a line cannot be returned, and a form
 * for the lines that can.
 */
export function ReturnSection({
  locale,
  eligibility,
  t,
}: {
  locale: Locale;
  eligibility: ReturnEligibility;
  t: ReturnsT;
}) {
  if (!eligibility.enabled || eligibility.shipments.length === 0) return null;
  const { reasons, photosRequired, shipments } = eligibility;
  return (
    <section
      aria-labelledby="return-heading"
      className="flex flex-col gap-3"
      data-testid="return-section"
    >
      <div className="flex flex-col gap-1">
        <h2 id="return-heading" className="text-lg font-semibold">
          {t("entry.heading")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("entry.intro")}</p>
        <p className="text-sm text-muted-foreground">{t("entry.exchangeNote")}</p>
      </div>
      <IntlProvider locale={locale} messages={getMessages(locale, ["returns"])}>
        <ul className="flex flex-col gap-3">
          {shipments.map((s) => {
            const open = s.lines.filter((l) => lineState(l).kind === "open");
            return (
              <li key={s.shipmentId}>
                <Card className="flex flex-col gap-3 p-4">
                  <p className="font-medium">
                    {s.deliveredAt
                      ? t("entry.shipmentDelivered", {
                          seller: s.sellerName,
                          date: formatDate(s.deliveredAt, locale),
                        })
                      : t("entry.shipmentFrom", { seller: s.sellerName })}
                  </p>
                  <ul className="flex flex-col gap-2">
                    {s.lines.map((l) => {
                      const st = lineState(l);
                      return (
                        <li key={l.orderItemId} className="flex flex-col text-sm">
                          <span className="font-medium">{l.title}</span>
                          {st.kind === "open" ? (
                            <>
                              <span className="text-muted-foreground">
                                {t("entry.canReturn", {
                                  available: l.qtyAvailable,
                                  delivered: l.qtyDelivered,
                                })}
                              </span>
                              {l.windowEndsAt ? (
                                <span className="text-muted-foreground">
                                  {t("entry.returnBy", {
                                    date: formatDate(l.windowEndsAt, locale),
                                  })}
                                </span>
                              ) : null}
                              {!st.both ? (
                                <span className="text-muted-foreground">
                                  {l.blockedChangeOfMind
                                    ? t("entry.onlyFault", {
                                        why: t(`block.${l.blockedChangeOfMind}`),
                                      })
                                    : t("entry.onlyChange", {
                                        why: t(`block.${l.blockedFault ?? "not_delivered"}`),
                                      })}
                                </span>
                              ) : null}
                            </>
                          ) : st.kind === "taken" ? (
                            <span className="text-muted-foreground">{t("entry.taken")}</span>
                          ) : (
                            <span className="text-muted-foreground">{t(`block.${st.code}`)}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  {open.length > 0 ? (
                    <ReturnForm
                      locale={locale}
                      shipmentId={s.shipmentId}
                      lines={open}
                      reasons={reasons}
                      rule={photosRequired}
                    />
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      </IntlProvider>
      <p className="text-sm">
        <Link
          href={localePath(locale, "/account/returns")}
          className="inline-flex min-h-11 items-center underline underline-offset-4"
        >
          {t("entry.myReturns")}
        </Link>
      </p>
    </section>
  );
}
