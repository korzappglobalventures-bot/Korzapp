import {
  Alert,
  Button,
  Card,
  Field,
  Select,
  Skeleton,
  formatDateTime,
  formatMoney,
  humaniseCode,
} from "@korza/ui";
import { useDoneToast } from "../shell/done-toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import {
  COURIER_STATUSES,
  advanceCourierShipment,
  fetchCourierList,
  fetchCourierOverview,
} from "./courier-api";

/** Courier delivery for staff: is it on, what happened in the last day, every waybill, and (on the test system only) "Advance now". */
export function CourierDesk({
  status: statusProp,
  onStatusChange,
}: {
  /** The parcel status filter from the URL; without it the desk keeps its own (tests). */
  status?: string | undefined;
  onStatusChange?: ((status: string) => void) | undefined;
} = {}) {
  const t = useTranslations("adminDeliveryExceptions");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const qc = useQueryClient();
  const done = useDoneToast();
  const [ownStatus, setOwnStatus] = useState("");
  const status = onStatusChange ? (statusProp ?? "") : ownStatus;
  const setStatus = onStatusChange ?? setOwnStatus;
  const [failed, setFailed] = useState(false);
  const overview = useQuery({
    queryKey: ["admin-courier", "overview"],
    queryFn: fetchCourierOverview,
    retry: false,
  });
  const list = useQuery({
    queryKey: ["admin-courier", "list", status],
    queryFn: () => fetchCourierList(status || null),
    retry: false,
  });
  const advance = useMutation<
    void,
    Error,
    { shipmentId: string; assume: "reattempt" | "return" | null }
  >({
    mutationFn: (v) => advanceCourierShipment(v.shipmentId, v.assume),
    onSuccess: () => {
      done("delivery.courierAdvanced");
      return qc.invalidateQueries({ queryKey: ["admin-courier"] });
    },
  });
  const run = async (shipmentId: string, assume: "reattempt" | "return" | null) => {
    setFailed(false);
    try {
      await advance.mutateAsync({ shipmentId, assume });
    } catch {
      setFailed(true);
    }
  };
  const o = overview.data;
  const money = (p: number | null | undefined) => (p == null ? "—" : formatMoney(p, locale));
  const label = (s: string) =>
    (COURIER_STATUSES as readonly string[]).includes(s)
      ? t(`courier.status.${s}` as never)
      : t("courier.status.unknown");

  return (
    <section aria-labelledby="courier-desk-title" className="space-y-4">
      <div className="space-y-1">
        <h2 id="courier-desk-title" className="text-lg font-semibold">
          {t("courier.title")}
        </h2>
        <p className="max-w-[70ch] text-sm text-muted-foreground">{t("courier.intro")}</p>
      </div>
      {overview.isPending ? <Skeleton className="h-16 w-full" /> : null}
      {overview.isError ? <Alert variant="error">{t("courier.loadError")}</Alert> : null}
      {o ? (
        // One status line; the details sit behind a disclosure so the parcels stay above the fold.
        <Card className="space-y-2 p-4">
          <p className="font-medium">
            {o.on
              ? t("courier.stateOn")
              : o.kill_switch
                ? t("courier.stateKill")
                : t("courier.stateOff")}
          </p>
          {!o.bands_ok ? <p className="text-sm">{t("courier.noBands")}</p> : null}
          {o.dev_ok ? <p className="text-sm">{t("courier.testSystem")}</p> : null}
          <details className="text-sm">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-primary">
              {t("courier.details")}
            </summary>
            <ul className="space-y-1 pt-1 text-muted-foreground">
              {o.accounts.map((a) => (
                <li key={`${a.provider}-${a.status}`}>
                  {t("courier.account", {
                    provider: humaniseCode(a.provider),
                    status: humaniseCode(a.status),
                  })}
                </li>
              ))}
              <li>{t("courier.openQuestions", { count: o.open_ndr })}</li>
              {Object.entries(o.awb_24h).map(([k, n]) => (
                <li key={k}>
                  {label(k)}: {n}
                </li>
              ))}
            </ul>
          </details>
        </Card>
      ) : null}
      <Field label={t("courier.filter")} className="w-full sm:w-64">
        {(c) => (
          <Select {...c} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t("courier.all")}</option>
            {COURIER_STATUSES.map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      {failed ? <Alert variant="error">{t("courier.advanceFailed")}</Alert> : null}
      {list.isPending ? <Skeleton className="h-24 w-full" /> : null}
      {list.isError ? <Alert variant="error">{t("courier.loadError")}</Alert> : null}
      {list.data && list.data.length === 0 ? <p className="text-sm">{t("courier.empty")}</p> : null}
      {list.data && list.data.length > 0 ? (
        <ul className="space-y-2">
          {list.data.map((r) => (
            <li key={r.awb_id}>
              <Card className="space-y-1 p-3">
                <p className="font-medium">
                  {t("courier.row", { order: String(r.order_no), shop: r.seller_name })}
                </p>
                <p className="text-sm">
                  {r.awb_code} · {r.courier_name} · {label(r.status)}
                  {r.ndr_open ? ` · ${t("courier.questionOpen")}` : ""}
                </p>
                <p className="text-sm text-muted-foreground">
                  {t("courier.rowMeta", {
                    attempts: r.delivery_attempts,
                    fare: money(r.fare_paise),
                    at: formatDateTime(r.created_at, locale),
                  })}
                </p>
                {o?.dev_ok &&
                !["delivered", "rto_delivered", "lost", "damaged"].includes(r.status) ? (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button
                      variant="outline"
                      disabled={advance.isPending}
                      onClick={() => void run(r.shipment_id, null)}
                    >
                      {t("courier.advanceNow")}
                    </Button>
                    {r.ndr_open ? (
                      <>
                        <Button
                          variant="outline"
                          disabled={advance.isPending}
                          onClick={() => void run(r.shipment_id, "reattempt")}
                        >
                          {t("courier.assumeReattempt")}
                        </Button>
                        <Button
                          variant="outline"
                          disabled={advance.isPending}
                          onClick={() => void run(r.shipment_id, "return")}
                        >
                          {t("courier.assumeReturn")}
                        </Button>
                      </>
                    ) : null}
                  </div>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
