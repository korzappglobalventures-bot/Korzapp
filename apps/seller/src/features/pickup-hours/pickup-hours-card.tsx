import { Alert, Button, Card, Field, inputClassName } from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "../auth/seller-role";
import { DAYS, HOURS_MAX, type Day, type Hours } from "./api";
import { usePickupHours, useSavePickupHours } from "./hooks";

/** Keeps only non-empty trimmed days; the database cleans the text again. */
export function cleanHours(draft: Hours): Hours {
  const out: Hours = {};
  for (const d of DAYS) {
    const v = (draft[d] ?? "").trim();
    if (v) out[d] = v;
  }
  return out;
}

/** Pickup hours (migration 0234): one short line per weekday, shown on the shop page and next to the pickup choice at checkout. */
export function PickupHoursCard() {
  const t = useTranslations("wave3Seller");
  const { agentOnly, ready } = useAgentOnly();
  const q = usePickupHours();
  const save = useSavePickupHours();
  const [draft, setDraft] = useState<Hours | null>(null);
  const [saved, setSaved] = useState(false);

  if (!ready || agentOnly || q.isError || q.isPending) return null;
  const shown: Hours = draft ?? q.data;
  const tooLong = DAYS.some((d) => (shown[d] ?? "").trim().length > HOURS_MAX);
  const dirty = JSON.stringify(cleanHours(shown)) !== JSON.stringify(cleanHours(q.data));

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (tooLong) return;
    setSaved(false);
    save.mutate(
      { hours: cleanHours(shown), idempotencyKey: crypto.randomUUID() },
      {
        onSuccess: () => {
          setDraft(null);
          setSaved(true);
        },
      },
    );
  };

  return (
    <Card className="p-4">
      <form onSubmit={onSubmit} className="space-y-3" noValidate>
        <div className="space-y-1">
          <h2 className="text-base font-semibold">{t("pickupHours.title")}</h2>
          <p className="text-sm text-muted-foreground">{t("pickupHours.hint")}</p>
        </div>
        {save.isError ? <Alert variant="error">{t("pickupHours.error")}</Alert> : null}
        {saved && !save.isError ? <Alert variant="success">{t("pickupHours.saved")}</Alert> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          {DAYS.map((d: Day) => (
            <Field
              key={d}
              label={t(`pickupHours.day.${d}`)}
              error={
                (shown[d] ?? "").trim().length > HOURS_MAX
                  ? t("pickupHours.tooLong", { max: HOURS_MAX })
                  : undefined
              }
            >
              {(p) => (
                <input
                  {...p}
                  type="text"
                  autoComplete="off"
                  placeholder={t("pickupHours.example")}
                  className={inputClassName}
                  value={shown[d] ?? ""}
                  onChange={(e) => {
                    setSaved(false);
                    setDraft({ ...shown, [d]: e.target.value });
                  }}
                />
              )}
            </Field>
          ))}
        </div>
        <Button type="submit" disabled={tooLong || !dirty || save.isPending}>
          {t("pickupHours.save")}
        </Button>
      </form>
    </Card>
  );
}
