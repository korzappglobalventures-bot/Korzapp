import {
  Button,
  Card,
  EmptyState,
  Skeleton,
  StatusChip,
  buttonVariants,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useLocale, useTranslations } from "use-intl";
import { useSellerDetail } from "./hooks";
import { SellerRemoval } from "./seller-removal";
import type { SellerDetail } from "./schema";
import { useSellerStatusLabel, VerifiedMakerBadge } from "./sellers-view";

function Section({ heading, children }: { heading: ReactNode; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-sm font-semibold text-muted-foreground">{heading}</h2>
      {children}
    </section>
  );
}

function useFormat() {
  const t = useTranslations("adminSellers");
  const locale = useLocale();
  const tag = locale === "hi" ? "hi-IN" : "en-IN";
  return {
    date: (iso: string) =>
      new Date(iso.length === 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(tag, {
        dateStyle: "medium",
      }),
    last4: (v: string | null) =>
      v === null ? t("detail.notProvided") : t("detail.masked", { last4: v }),
    label: (prefix: string, key: string) =>
      t.has(`${prefix}.${key}` as never) ? t(`${prefix}.${key}` as never) : key,
  };
}

type HistoryRow = { at: string; text: string; reason: string | null };

function history(
  d: SellerDetail,
  f: ReturnType<typeof useFormat>,
  t: ReturnType<typeof useTranslations>,
) {
  const rows: HistoryRow[] = [
    ...d.application_events.map((e) => ({
      at: e.at,
      text: f.label("detail.eventKind", e.kind),
      reason: e.reason,
    })),
    ...d.maker_history.map((h) => ({
      at: h.decided_at ?? h.requested_at ?? "",
      text: t("detail.makerEvent", { status: f.label("detail.makerStatus", h.status) }),
      reason: h.reason,
    })),
  ].filter((r) => r.at !== "");
  return rows.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

function DetailBody({ d }: { d: SellerDetail }) {
  const t = useTranslations("adminSellers");
  const f = useFormat();
  const statusLabel = useSellerStatusLabel();
  const rows = history(d, f, t);
  const shipments = Object.values(d.counts.shipments_30d).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-6">
      <Section
        heading={
          <span className="flex flex-wrap items-center gap-2">
            <StatusChip machine="seller" status={d.status} label={statusLabel(d.status)} />
            {d.maker.verified ? <VerifiedMakerBadge /> : null}
          </span>
        }
      >
        <Card className="space-y-1 p-3 text-sm">
          {d.legal_name ? (
            <p>
              {t("detail.legalName")}: {d.legal_name}
            </p>
          ) : null}
          <p>
            {t("detail.slug")}: {d.slug}
          </p>
          <p>
            {t("detail.city")}: {d.city ?? t("detail.notProvided")}
          </p>
          <p>
            {t("detail.state")}: {d.home_state_code}
          </p>
          <p>
            {t("detail.segment")}: {f.label("segment", d.tax_segment)}
          </p>
          <p>
            {t("detail.created")}: {f.date(d.created_at)}
          </p>
          {d.approved_at ? (
            <p>
              {t("detail.approved")}: {f.date(d.approved_at)}
            </p>
          ) : null}
        </Card>
        <div className="flex flex-wrap gap-2">
          <Link
            to="/kyc/$sellerId"
            params={{ sellerId: d.seller_id }}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("detail.kycLink")}
          </Link>
        </div>
      </Section>

      <Section heading={t("detail.headingIdentifiers")}>
        <Card className="space-y-1 p-3 text-sm">
          <p>
            {t("detail.gstin")}: {f.last4(d.tax_ids.gstin_last4)}
          </p>
          <p>
            {t("detail.udyam")}: {f.last4(d.tax_ids.udyam_last4)}
          </p>
          <p>
            {t("detail.enrolment")}: {f.last4(d.tax_ids.enrolment_last4)}
          </p>
          <p>
            {t("detail.pan")}: {f.last4(d.tax_ids.pan_last4)}
          </p>
        </Card>
        <p className="text-sm text-muted-foreground">{t("detail.identifiersNote")}</p>
      </Section>

      <Section heading={t("detail.headingBank")}>
        {d.bank ? (
          <p className="text-sm">
            {t("detail.bankLine", {
              status: f.label("detail.bankStatus", d.bank.status),
              last4: d.bank.last4,
            })}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{t("detail.bankNone")}</p>
        )}
      </Section>

      <Section heading={t("detail.headingMaker")}>
        {d.maker.verified && d.maker.badge_valid_to ? (
          <p className="text-sm">
            {t("detail.badgeValidTo", { date: f.date(d.maker.badge_valid_to) })}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{t("detail.notVerified")}</p>
        )}
        {d.maker.open_request ? (
          <p className="text-sm">
            {t("detail.makerOpenRequest")}{" "}
            <Link to="/maker-verifications" className="underline underline-offset-2">
              {t("detail.makerLink")}
            </Link>
          </p>
        ) : null}
      </Section>

      <Section heading={t("detail.headingStore")}>
        {d.store.saved ? (
          <Card className="space-y-1 p-3 text-sm">
            <p>{d.store.logo_path ? t("detail.logoSet") : t("detail.logoNotSet")}</p>
            {d.store.description ? <p>{d.store.description}</p> : null}
            {d.store.maker_story ? (
              <p className="whitespace-pre-line text-muted-foreground">{d.store.maker_story}</p>
            ) : null}
          </Card>
        ) : (
          <p className="text-sm text-muted-foreground">{t("detail.storeNotSaved")}</p>
        )}
      </Section>

      <Section heading={t("detail.headingActivity")}>
        <Card className="space-y-1 p-3 text-sm">
          <p>
            {t("detail.products")}:{" "}
            {Object.entries(d.counts.products)
              .map(([k, n]) => `${f.label("detail.productStatus", k)} ${n}`)
              .join(" · ")}
          </p>
          <p>{t("detail.orders30", { count: d.counts.orders_30d })}</p>
          <p>{t("detail.shipments30", { count: shipments })}</p>
          <p>{t("detail.grievancesOpen", { count: d.counts.grievances_open })}</p>
          <p>{t("detail.ticketsOpen", { count: d.counts.tickets_open_raised_by_seller })}</p>
        </Card>
      </Section>

      <Section heading={t("detail.headingHistory")}>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>
        ) : (
          <ul className="space-y-2">
            {rows.map((r, i) => (
              <li key={`${r.at}-${i}`}>
                <Card className="space-y-0.5 p-3 text-sm">
                  <p className="font-medium">{r.text}</p>
                  <p className="tabular-nums text-muted-foreground">{f.date(r.at)}</p>
                  {r.reason ? <p>{r.reason}</p> : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
        <p className="text-sm text-muted-foreground">{t("detail.historyNote")}</p>
      </Section>

      <Section heading={t("detail.headingNotYet")}>
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
          <li>{t("detail.notYet.gstThreshold")}</li>
          <li>{t("detail.notYet.commission")}</li>
          <li>{t("detail.notYet.fieldVisits")}</li>
          <li>{t("detail.notYet.actions")}</li>
        </ul>
      </Section>
    </div>
  );
}

/** /sellers/$sellerId: one seller. Details are read only; close and delete are below them (0176). Opening it writes an audit row (api.admin_seller_detail, 0111). */
export function SellerDetailView({ sellerId }: { sellerId: string }) {
  const t = useTranslations("adminSellers");
  const q = useSellerDetail(sellerId);
  const navigate = useNavigate();
  const showSkeleton = useDelayed(q.isPending);

  let body;
  if (q.isError) {
    const code = q.error.message;
    body = (
      <EmptyState
        role="alert"
        title={code === "not_found" ? t("detail.notFoundTitle") : t("errorTitle")}
        hint={
          code === "not_found"
            ? t("detail.notFoundHint")
            : code === "forbidden"
              ? t("errorForbidden")
              : t("errorHint")
        }
        action={
          code === "forbidden" || code === "not_found" ? undefined : (
            <Button onClick={() => void q.refetch()}>{t("retry")}</Button>
          )
        }
      />
    );
  } else if (q.isPending) {
    body = showSkeleton ? (
      <div className="space-y-2" aria-busy="true">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-10 w-full" />
        ))}
      </div>
    ) : null;
  } else {
    body = <DetailBody d={q.data} />;
  }

  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Link
          to="/sellers"
          className="inline-flex min-h-11 items-center text-sm underline underline-offset-2"
        >
          {t("detail.backToList")}
        </Link>
        <h1 className="text-xl font-semibold">{q.data?.display_name ?? t("detail.heading")}</h1>
        <p className="text-sm text-muted-foreground">{t("detail.readOnlyNote")}</p>
      </div>
      {body}
      {q.data ? (
        <SellerRemoval
          sellerId={sellerId}
          name={q.data.display_name}
          status={q.data.status}
          onDone={(kind) => void (kind === "delete" ? navigate({ to: "/sellers" }) : q.refetch())}
        />
      ) : null}
    </div>
  );
}
