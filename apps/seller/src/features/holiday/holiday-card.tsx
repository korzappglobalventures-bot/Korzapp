import { Alert, Button, Card, Field, inputClassName } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { useEndHoliday, useHoliday, useSetHoliday } from "./hooks";

export const HOLIDAY_MESSAGE_MAX = 200;

/** True when both are YYYY-MM-DD and to is not before from. Day-level only: the database decides what is in force (India dates). */
export function holidayDatesValid(from: string, to: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to) && to >= from;
}

/** Store holiday (migration 0233): from and to day plus an optional note. Listings stay visible; checkout offers nothing meanwhile. */
export function HolidayCard() {
  const t = useTranslations("wave3Seller");
  const { agentOnly, ready } = useAgentOnly();
  const q = useHoliday();
  const save = useSetHoliday();
  const end = useEndHoliday();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [message, setMessage] = useState("");
  const [done, setDone] = useState<"saved" | "ended" | null>(null);

  if (!ready || agentOnly || q.isError || q.isPending) return null;
  const h = q.data;
  const running = h !== null && !h.ended && !h.over;
  const valid = holidayDatesValid(from, to) && message.length <= HOLIDAY_MESSAGE_MAX;

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    setDone(null);
    save.mutate(
      { from, to, message, idempotencyKey: crypto.randomUUID() },
      { onSuccess: () => setDone("saved") },
    );
  };

  return (
    <Card className="p-4">
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("holiday.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("holiday.hint")}</p>
        </div>
        {save.isError ? <Alert variant="error">{t("holiday.error")}</Alert> : null}
        {end.isError ? <Alert variant="error">{t("holiday.endError")}</Alert> : null}
        {done === "saved" && !save.isError ? (
          <Alert variant="success">{t("holiday.saved")}</Alert>
        ) : null}
        {done === "ended" && !end.isError ? (
          <Alert variant="success">{t("holiday.ended")}</Alert>
        ) : null}
        {running && h ? (
          <Alert variant="info">
            {h.active
              ? t("holiday.activeNow", { from: h.from_day, to: h.to_day })
              : t("holiday.upcoming", { from: h.from_day, to: h.to_day })}
          </Alert>
        ) : (
          <p className="text-sm text-muted-foreground">{t("holiday.none")}</p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t("holiday.from")}>
            {(p) => (
              <input
                {...p}
                type="date"
                className={inputClassName}
                value={from}
                onChange={(e) => {
                  setDone(null);
                  setFrom(e.target.value);
                }}
              />
            )}
          </Field>
          <Field
            label={t("holiday.to")}
            error={from && to && to < from ? t("holiday.datesInvalid") : undefined}
          >
            {(p) => (
              <input
                {...p}
                type="date"
                className={inputClassName}
                value={to}
                min={from || undefined}
                onChange={(e) => {
                  setDone(null);
                  setTo(e.target.value);
                }}
              />
            )}
          </Field>
        </div>
        <Field
          label={t("holiday.message")}
          hint={t("holiday.messageHint", { max: HOLIDAY_MESSAGE_MAX })}
        >
          {(p) => (
            <textarea
              {...p}
              rows={2}
              maxLength={HOLIDAY_MESSAGE_MAX}
              className={inputClassName}
              value={message}
              onChange={(e) => {
                setDone(null);
                setMessage(e.target.value);
              }}
            />
          )}
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!valid || save.isPending}>
            {t("holiday.save")}
          </Button>
          {running ? (
            <Button
              type="button"
              variant="outline"
              disabled={end.isPending}
              onClick={() => {
                setDone(null);
                end.mutate(crypto.randomUUID(), { onSuccess: () => setDone("ended") });
              }}
            >
              {t("holiday.end")}
            </Button>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
