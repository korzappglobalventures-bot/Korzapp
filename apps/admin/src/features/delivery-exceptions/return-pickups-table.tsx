import {
  Alert,
  Field,
  Select,
  Skeleton,
  formatDateTime,
  formatMoney,
  humaniseCode,
} from "@korza/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { RETURN_PICKUP_STATUSES, fetchReturnPickupStuck, fetchReturnPickups } from "./rider-api";

/** Rider pickups of returns for staff (migration 0195). Read only: the return itself is opened from here, where a rider can be asked for or cancelled. */
export function ReturnPickupsTable({
  status: statusProp,
  onStatusChange,
}: {
  /** The status filter from the URL; without it the table keeps its own (tests). */
  status?: string | undefined;
  onStatusChange?: ((status: string) => void) | undefined;
} = {}) {
  const t = useTranslations("adminDeliveryExceptions");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const [ownStatus, setOwnStatus] = useState("");
  const status = onStatusChange ? (statusProp ?? "") : ownStatus;
  const setStatus = onStatusChange ?? setOwnStatus;
  const list = useQuery({
    queryKey: ["admin-rider", "return-pickups", status],
    queryFn: () => fetchReturnPickups(status || null),
    retry: false,
  });
  const stuck = useQuery({
    queryKey: ["admin-rider", "return-pickups-stuck"],
    queryFn: fetchReturnPickupStuck,
    retry: false,
  });
  const reasonText = (reason: string, minutes: number) =>
    (t as unknown as (k: string, v: { minutes: number }) => string)(
      `rider.returnPickups.stuck.reason.${reason}`,
      { minutes },
    );
  const money = (p: number | null | undefined) => (p == null ? "—" : formatMoney(p, locale));
  const statusLabel = (s: string) =>
    t.has(`rider.status.${s}` as never) ? t(`rider.status.${s}` as never) : humaniseCode(s);
  return (
    <section aria-labelledby="return-pickups-title" className="space-y-3 pt-4">
      <div className="space-y-1">
        <h3 id="return-pickups-title" className="text-lg font-semibold">
          {t("rider.returnPickups.title")}
        </h3>
        <p className="max-w-[70ch] text-sm text-muted-foreground">
          {t("rider.returnPickups.intro")}
        </p>
      </div>
      {stuck.data && stuck.data.count > 0 ? (
        <Alert variant="info">
          <p className="font-medium">
            {stuck.data.count === 1
              ? t("rider.returnPickups.stuck.one")
              : t("rider.returnPickups.stuck.many", { count: stuck.data.count })}
          </p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {stuck.data.items.map((i) => (
              <li key={i.pickup_id}>
                <Link
                  to="/returns/$returnId"
                  params={{ returnId: i.return_id }}
                  className="font-medium underline"
                >
                  {i.short_code}
                </Link>{" "}
                · {i.seller_name} · {reasonText(i.reason, i.minutes)}
              </li>
            ))}
          </ul>
        </Alert>
      ) : null}
      <Field label={t("rider.returnPickups.filter")} className="w-full sm:w-64">
        {(c) => (
          <Select {...c} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("rider.returnPickups.all")}</option>
            {RETURN_PICKUP_STATUSES.map((s) => (
              <option key={s} value={s}>
                {statusLabel(s)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {list.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {list.isError ? <Alert variant="error">{t("rider.loadError")}</Alert> : null}
      {list.data && list.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("rider.returnPickups.empty")}</p>
      ) : null}
      {list.data && list.data.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm [&_td]:px-3 [&_td]:py-2 [&_th]:px-3 [&_th]:py-2 [&_thead_th]:font-medium [&_thead_th]:text-muted-foreground">
            <caption className="sr-only">{t("rider.returnPickups.tableLabel")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("rider.returnPickups.columns.return")}</th>
                <th scope="col">{t("rider.columns.order")}</th>
                <th scope="col">{t("rider.columns.seller")}</th>
                <th scope="col">{t("rider.columns.status")}</th>
                <th scope="col">{t("rider.returnPickups.columns.rider")}</th>
                <th scope="col">{t("rider.columns.fare")}</th>
                <th scope="col">{t("rider.columns.at")}</th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((p) => (
                <tr key={p.pickup_id} className="border-t border-border">
                  <th scope="row" className="font-medium tabular-nums">
                    <Link
                      to="/returns/$returnId"
                      params={{ returnId: p.return_id }}
                      className="underline"
                    >
                      {p.short_code}
                    </Link>
                  </th>
                  <td>{p.order_no}</td>
                  <td>{p.seller_name}</td>
                  <td>
                    {p.provider ? `${humaniseCode(p.provider)} ` : ""}#{p.attempt} ·{" "}
                    {statusLabel(p.status)}
                    {p.failure_code ? ` (${humaniseCode(p.failure_code).toLowerCase()})` : ""}
                    {p.cancel_requested ? ` · ${t("rider.returnPickups.cancelAsked")}` : ""}
                    {p.stuck_reason ? (
                      <span className="block font-medium">
                        {t("rider.returnPickups.stuck.stuckNote")}:{" "}
                        {reasonText(p.stuck_reason, p.stuck_minutes ?? 0)}
                      </span>
                    ) : null}
                  </td>
                  <td>{p.rider_label ?? "—"}</td>
                  <td className="tabular-nums">{money(p.final_fare_paise ?? p.fare_paise)}</td>
                  <td className="tabular-nums">{formatDateTime(p.created_at, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
