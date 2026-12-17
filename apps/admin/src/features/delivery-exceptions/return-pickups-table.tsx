import { Alert, Skeleton, formatDateTime } from "@korza/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { RETURN_PICKUP_STATUSES, fetchReturnPickupStuck, fetchReturnPickups } from "./rider-api";

/** Rider pickups of returns for staff (migration 0195). Read only: the return itself is opened from here, where a rider can be asked for or cancelled. */
export function ReturnPickupsTable() {
  const t = useTranslations("adminDeliveryExceptions");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const [status, setStatus] = useState("");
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
  const money = (p: number | null | undefined) =>
    p == null
      ? "-"
      : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(p / 100);
  return (
    <section aria-labelledby="return-pickups-title" className="space-y-3 pt-4">
      <div className="space-y-1">
        <h3 id="return-pickups-title" className="text-base font-semibold">
          {t("rider.returnPickups.title")}
        </h3>
        <p className="text-sm text-muted-foreground">{t("rider.returnPickups.intro")}</p>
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
      <label className="flex items-center gap-2 text-sm">
        {t("rider.filter")}
        <select
          className="h-11 rounded-md border border-border bg-background px-2"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t("rider.all")}</option>
          {RETURN_PICKUP_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`rider.status.${s}` as never)}
            </option>
          ))}
        </select>
      </label>
      {list.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {list.isError ? <Alert variant="error">{t("rider.loadError")}</Alert> : null}
      {list.data && list.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("rider.returnPickups.empty")}</p>
      ) : null}
      {list.data && list.data.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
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
                    {p.provider ? `${p.provider} ` : ""}#{p.attempt} ·{" "}
                    {t(`rider.status.${p.status}` as never)}
                    {p.failure_code ? ` (${p.failure_code})` : ""}
                    {p.cancel_requested ? ` · ${t("rider.returnPickups.cancelAsked")}` : ""}
                    {p.stuck_reason ? (
                      <span className="block font-medium">
                        {t("rider.returnPickups.stuck.stuckNote")}:{" "}
                        {reasonText(p.stuck_reason, p.stuck_minutes ?? 0)}
                      </span>
                    ) : null}
                  </td>
                  <td>{p.rider_label ?? "-"}</td>
                  <td className="tabular-nums">{money(p.final_fare_paise ?? p.fare_paise)}</td>
                  <td>{formatDateTime(p.created_at, locale)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
