import { Alert, Button, Card, Skeleton, formatDateTime } from "@korza/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  RIDER_STATUSES,
  fetchRiderBookings,
  fetchRiderOverview,
  fetchRiderReadiness,
  type RiderReadiness,
  rebookRider,
} from "./rider-api";
import { ReturnPickupsTable } from "./return-pickups-table";

/** Rider delivery (HYPERLOCAL) for staff: is it on, which accounts exist, what happened in the last day, and a rebook action. Read mostly; money is not shown to sellers, only here. */
export function RiderDesk() {
  const t = useTranslations("adminDeliveryExceptions");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const qc = useQueryClient();
  const [status, setStatus] = useState<string>("");
  const [target, setTarget] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<"reason" | "failed" | null>(null);
  const overview = useQuery({
    queryKey: ["admin-rider", "overview"],
    queryFn: fetchRiderOverview,
    retry: false,
  });
  // The checklist is a help, never a blocker: if it cannot load, the rest of the desk still works.
  const readiness = useQuery({
    queryKey: ["admin-rider", "readiness"],
    queryFn: fetchRiderReadiness,
    retry: false,
  });
  const list = useQuery({
    queryKey: ["admin-rider", "bookings", status],
    queryFn: () => fetchRiderBookings(status || null),
    retry: false,
  });
  const rebook = useMutation<void, Error, { shipmentId: string; reason: string }>({
    mutationFn: (v) => rebookRider(v.shipmentId, v.reason),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-rider"] }),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const r = reason.trim();
    if (r.length < 3 || !target) return setError("reason");
    try {
      await rebook.mutateAsync({ shipmentId: target, reason: r });
      setTarget(null);
      setReason("");
    } catch {
      setError("failed");
    }
  };

  const o = overview.data;
  const money = (p: number | null | undefined) =>
    p == null
      ? "-"
      : new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(p / 100);

  return (
    <section aria-labelledby="rider-desk-title" className="space-y-3 pt-4">
      <div className="space-y-1">
        <h2 id="rider-desk-title" className="text-lg font-semibold">
          {t("rider.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("rider.intro")}</p>
      </div>

      {readiness.data ? <ReadinessCard data={readiness.data} /> : null}
      {overview.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {overview.isError ? <Alert variant="error">{t("rider.loadError")}</Alert> : null}
      {o ? (
        <Card className="space-y-3 p-4">
          <p className="font-medium">
            {o.on ? t("rider.stateOn") : o.kill_switch ? t("rider.stateKill") : t("rider.stateOff")}
          </p>
          <dl className="grid gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{t("rider.feeModel")}</dt>
              <dd>{o.fee_model_ok ? t("rider.feeModelOk") : t("rider.feeModelMissing")}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("rider.quotes")}</dt>
              <dd>
                {t("rider.quotesValue", {
                  yes: o.quotes_1h.serviceable,
                  no: o.quotes_1h.unserviceable,
                })}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("rider.unavailable")}</dt>
              <dd>{o.unavailable_shipments}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{t("rider.bookings24")}</dt>
              <dd>
                {Object.keys(o.bookings_24h).length === 0
                  ? t("rider.none")
                  : Object.entries(o.bookings_24h)
                      .map(([s, n]) => `${t(`rider.status.${s}` as never)}: ${n}`)
                      .join(", ")}
              </dd>
            </div>
          </dl>
          <div>
            <h3 className="text-sm font-medium">{t("rider.accounts")}</h3>
            {o.accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("rider.noAccounts")}</p>
            ) : (
              <ul className="text-sm">
                {o.accounts.map((a) => (
                  <li key={a.id}>
                    {a.provider} · {a.status} · {t("rider.priority", { n: a.priority })}
                    {a.secret_name ? ` · ${t("rider.secretName", { name: a.secret_name })}` : ""}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div>
            <h3 className="text-sm font-medium">{t("rider.config")}</h3>
            {Object.keys(o.config).length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("rider.noConfig")}</p>
            ) : (
              <ul className="text-sm">
                {Object.entries(o.config).map(([k, v]) => (
                  <li key={k}>
                    {k}: {JSON.stringify(v)}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Card>
      ) : null}

      <label className="flex items-center gap-2 text-sm">
        {t("rider.filter")}
        <select
          className="h-11 rounded-md border border-border bg-background px-2"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
        >
          <option value="">{t("rider.all")}</option>
          {RIDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {t(`rider.status.${s}` as never)}
            </option>
          ))}
        </select>
      </label>

      {list.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {list.isError ? <Alert variant="error">{t("rider.loadError")}</Alert> : null}
      {list.data && list.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("rider.empty")}</p>
      ) : null}
      {error ? <Alert variant="error">{t(`rider.errors.${error}` as never)}</Alert> : null}
      {list.data && list.data.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <caption className="sr-only">{t("rider.tableLabel")}</caption>
            <thead>
              <tr>
                <th scope="col">{t("rider.columns.order")}</th>
                <th scope="col">{t("rider.columns.seller")}</th>
                <th scope="col">{t("rider.columns.provider")}</th>
                <th scope="col">{t("rider.columns.status")}</th>
                <th scope="col">{t("rider.columns.fare")}</th>
                <th scope="col">{t("rider.columns.at")}</th>
                <th scope="col">
                  <span className="sr-only">{t("rider.columns.action")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {list.data.map((b) => (
                <tr key={b.booking_id} className="border-t border-border">
                  <td>{b.order_no}</td>
                  <td>{b.seller_name}</td>
                  <td>
                    {b.provider} #{b.attempt}
                  </td>
                  <td>
                    {t(`rider.status.${b.status}` as never)}
                    {b.failure_code ? ` (${b.failure_code})` : ""}
                  </td>
                  <td className="tabular-nums">{money(b.final_fare_paise ?? b.fare_paise)}</td>
                  <td>{formatDateTime(b.created_at, locale)}</td>
                  <td>
                    {[
                      "packed",
                      "partner_booked",
                      "partner_assigned",
                      "partner_unavailable",
                    ].includes(b.shipment_status) ? (
                      <Button
                        variant="outline"
                        onClick={() => {
                          setTarget(b.shipment_id);
                          setError(null);
                        }}
                      >
                        {t("rider.rebook")}
                        <span className="sr-only"> {b.order_no}</span>
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {target ? (
        <form onSubmit={(e) => void submit(e)} noValidate className="space-y-2">
          <label className="block text-sm">
            {t("rider.reasonLabel")}
            <input
              type="text"
              maxLength={300}
              className="mt-1 h-12 w-full rounded-md border border-border bg-background px-3"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <div className="flex gap-2">
            <Button type="submit" disabled={rebook.isPending}>
              {t("rider.confirmRebook")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setTarget(null)}>
              {t("rider.keep")}
            </Button>
          </div>
        </form>
      ) : null}
      <ReturnPickupsTable />
    </section>
  );
}

function ReadinessCard({ data }: { data: RiderReadiness }) {
  const t = useTranslations("adminDeliveryExceptions");
  const open = data.checks.filter((c) => c.level === "required" && c.ok !== true).length;
  return (
    <Card className="space-y-2 p-4" aria-labelledby="rider-ready-title">
      <h3 id="rider-ready-title" className="text-sm font-medium">
        {t("rider.ready.title")}
      </h3>
      <p className="text-sm text-muted-foreground">{t("rider.ready.intro")}</p>
      <p className="text-sm font-medium">
        {data.ready ? t("rider.ready.ready") : t("rider.ready.notReady", { n: open })}
      </p>
      {data.offered_now ? <p className="text-sm">{t("rider.ready.offeredNow")}</p> : null}
      <ul className="space-y-1 text-sm">
        {data.checks.map((c) => (
          <li key={c.key}>
            <span className="font-medium">
              {c.level === "manual"
                ? t("rider.ready.manual")
                : c.ok
                  ? t("rider.ready.done")
                  : t("rider.ready.open")}
            </span>
            {" · "}
            {t(`rider.ready.items.${c.key}` as never)}
            {c.level === "advice" ? ` (${t("rider.ready.advice")})` : ""}
          </li>
        ))}
      </ul>
    </Card>
  );
}
