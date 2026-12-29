import { GST_STATES } from "@korza/shared";
import {
  Skeleton,
  StatusChip,
  buttonVariants,
  formatDate,
  humaniseCode,
  useDelayed,
} from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useLocale, useTranslations } from "use-intl";
import { useSegmentLabel } from "../kyc/kyc-view";
import {
  AdminBack,
  AdminMain,
  AdminPage,
  DeskForbidden,
  DeskLoadError,
  DeskNotFound,
  isForbidden,
} from "../shell/admin-page";
import { listSearchFor } from "../shell/list-return";
import { CodStatusPanel } from "./cod-status-panel";
import { Fact, FactCard, FactList } from "./facts";
import { LicencesPanel } from "../moderation/licences-panel";
import { FieldVisitsPanel } from "./field-visits";
import { useSellerDetail } from "./hooks";
import { SellerRemoval } from "./seller-removal";
import type { SellerDetail } from "./schema";
import { useSellerStatusLabel, VerifiedMakerBadge } from "./sellers-view";

function useFormat() {
  const t = useTranslations("adminSellers");
  const locale = useLocale() === "hi" ? "hi" : "en";
  return {
    date: (iso: string) => formatDate(iso, locale),
    last4: (v: string | null) =>
      v === null ? t("detail.notProvided") : t("detail.masked", { last4: v }),
    label: (prefix: string, key: string) =>
      t.has(`${prefix}.${key}` as never) ? t(`${prefix}.${key}` as never) : humaniseCode(key),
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

/** The page's counts already show history, so the database would refuse a delete (people-catalog-7). */
export function sellerHasHistory(d: SellerDetail): boolean {
  const products = Object.values(d.counts.products).reduce((a, b) => a + b, 0);
  return (
    products > 0 ||
    d.counts.orders_30d > 0 ||
    d.counts.grievances_open > 0 ||
    d.counts.tickets_open_raised_by_seller > 0
  );
}

function DetailBody({ d }: { d: SellerDetail }) {
  const t = useTranslations("adminSellers");
  const f = useFormat();
  const segment = useSegmentLabel();
  const rows = history(d, f, t);
  const shipments = Object.values(d.counts.shipments_30d).reduce((a, b) => a + b, 0);
  const state = GST_STATES.find((s) => s.code === d.home_state_code)?.name;
  return (
    <div className="space-y-4">
      <FactCard title={t("detail.headingAbout")}>
        <FactList>
          {d.legal_name ? <Fact label={t("detail.legalName")} value={d.legal_name} /> : null}
          <Fact label={t("detail.slug")} value={d.slug} />
          <Fact label={t("detail.city")} value={d.city ?? t("detail.notProvided")} />
          <Fact label={t("detail.state")} value={state ?? t("detail.notProvided")} />
          <Fact label={t("detail.segment")} value={segment(d.tax_segment)} />
          <Fact label={t("detail.created")} value={f.date(d.created_at)} />
          {d.approved_at ? (
            <Fact label={t("detail.approved")} value={f.date(d.approved_at)} />
          ) : null}
        </FactList>
        <div className="flex flex-wrap gap-2 pt-1">
          <Link
            to="/kyc/$sellerId"
            params={{ sellerId: d.seller_id }}
            className={buttonVariants({ variant: "outline" })}
          >
            {t("detail.kycLink")}
          </Link>
        </div>
      </FactCard>

      <FactCard title={t("detail.headingIdentifiers")}>
        <FactList>
          <Fact label={t("detail.gstin")} value={f.last4(d.tax_ids.gstin_last4)} />
          <Fact label={t("detail.udyam")} value={f.last4(d.tax_ids.udyam_last4)} />
          <Fact label={t("detail.enrolment")} value={f.last4(d.tax_ids.enrolment_last4)} />
          <Fact label={t("detail.pan")} value={f.last4(d.tax_ids.pan_last4)} />
        </FactList>
        <p className="max-w-prose text-sm text-muted-foreground">{t("detail.identifiersNote")}</p>
      </FactCard>

      <FactCard title={t("detail.headingBank")}>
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
      </FactCard>

      <FactCard title={t("detail.headingMaker")}>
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
            <Link
              to="/maker-verifications"
              className="inline-flex min-h-11 items-center underline underline-offset-2"
            >
              {t("detail.makerLink")}
            </Link>
          </p>
        ) : null}
      </FactCard>

      <FactCard title={t("detail.headingStore")}>
        {d.store.saved ? (
          <div className="space-y-1 text-sm">
            <p>{d.store.logo_path ? t("detail.logoSet") : t("detail.logoNotSet")}</p>
            {d.store.description ? <p>{d.store.description}</p> : null}
            {d.store.maker_story ? (
              <p className="whitespace-pre-line text-muted-foreground">{d.store.maker_story}</p>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("detail.storeNotSaved")}</p>
        )}
      </FactCard>

      <FactCard title={t("detail.headingActivity")}>
        <FactList>
          <Fact
            label={t("detail.products")}
            value={
              Object.entries(d.counts.products)
                .map(([k, n]) => `${f.label("detail.productStatus", k)} ${n}`)
                .join(" · ") || "0"
            }
          />
          <Fact label={t("detail.orders30Label")} value={d.counts.orders_30d} />
          <Fact label={t("detail.shipments30Label")} value={shipments} />
          <Fact label={t("detail.grievancesOpenLabel")} value={d.counts.grievances_open} />
          <Fact
            label={t("detail.ticketsOpenLabel")}
            value={d.counts.tickets_open_raised_by_seller}
          />
        </FactList>
      </FactCard>

      <FactCard title={t("detail.headingHistory")}>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("detail.historyEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {rows.map((r, i) => (
              <li key={`${r.at}-${i}`} className="space-y-0.5 py-2 text-sm">
                <p className="font-medium">{r.text}</p>
                <p className="tabular-nums text-muted-foreground">{f.date(r.at)}</p>
                {r.reason ? <p>{r.reason}</p> : null}
              </li>
            ))}
          </ul>
        )}
        <p className="max-w-prose text-sm text-muted-foreground">{t("detail.historyNote")}</p>
      </FactCard>
    </div>
  );
}

function BackToList() {
  const t = useTranslations("adminSellers");
  return (
    <AdminBack to="/sellers" search={listSearchFor("/sellers")}>
      {t("detail.backToList")}
    </AdminBack>
  );
}

/**
 * /sellers/$sellerId: one seller. The h1 is the seller's name, the back link above it keeps the directory's filters.
 * Details are read only; close and delete are below them (0176). Opening it writes an audit row (api.admin_seller_detail, 0111).
 */
export function SellerDetailView({ sellerId }: { sellerId: string }) {
  const t = useTranslations("adminSellers");
  const q = useSellerDetail(sellerId);
  const navigate = useNavigate();
  const statusLabel = useSellerStatusLabel();
  const showSkeleton = useDelayed(q.isPending);

  if (q.isError) {
    const code = q.error.message;
    return (
      <AdminMain narrow>
        <BackToList />
        {isForbidden(q.error) ? (
          <DeskForbidden headingLevel={1} />
        ) : code === "not_found" ? (
          <DeskNotFound
            headingLevel={1}
            title={t("detail.notFoundTitle")}
            hint={t("detail.notFoundHint")}
            backTo="/sellers"
            backSearch={listSearchFor("/sellers")}
            backLabel={t("detail.backToList")}
          />
        ) : (
          <DeskLoadError
            headingLevel={1}
            title={t("detail.loadError")}
            onRetry={() => void q.refetch()}
            retrying={q.isRefetching}
          />
        )}
      </AdminMain>
    );
  }
  if (q.isPending) {
    return (
      <AdminPage narrow title={t("detail.heading")} back={<BackToList />}>
        <div className={showSkeleton ? "space-y-4" : "invisible space-y-4"} aria-busy="true">
          <Skeleton className="h-72 w-full" />
          <Skeleton className="h-48 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      </AdminPage>
    );
  }

  const d = q.data;
  return (
    <AdminPage
      narrow
      title={d.display_name}
      back={<BackToList />}
      description={t("detail.readOnlyNote")}
      meta={
        <>
          <StatusChip machine="seller" status={d.status} label={statusLabel(d.status)} />
          {d.maker.verified ? <VerifiedMakerBadge /> : null}
        </>
      }
    >
      <div className="space-y-4">
        <DetailBody d={d} />
        <FieldVisitsPanel sellerId={sellerId} />
        {/* Shows itself only to staff who may moderate listings; for anyone else the read is refused and nothing is drawn. */}
        <LicencesPanel sellerId={sellerId} />
        <CodStatusPanel sellerId={sellerId} name={d.display_name} codStatus={d.cod_status} />
        <SellerRemoval
          sellerId={sellerId}
          name={d.display_name}
          status={d.status}
          hasHistory={sellerHasHistory(d)}
          onDone={(kind) =>
            void (kind === "delete"
              ? navigate({ to: "/sellers", search: listSearchFor("/sellers") as never })
              : q.refetch())
          }
        />
      </div>
    </AdminPage>
  );
}
