import { Alert, Button, Card, Field, Input, Select, Skeleton, Textarea } from "@korza/ui";
import { useDoneToast } from "../shell/done-toast";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { z } from "zod";
import { supabase } from "../../lib/supabase";

/** Field-visit log (migration 0244, DBSCHEMA C-247). A reading aid: a date, an outcome from a short list and a plain-text note. No score, no cohorts. */
export const VISIT_OUTCOMES = [
  "ok",
  "follow_up",
  "not_present",
  "address_not_found",
  "refused",
] as const;
export const NOTE_MIN = 3;
export const NOTE_MAX = 1000;

const visitsSchema = z.object({
  can_add: z.boolean().nullable(),
  items: z.array(
    z.object({
      id: z.string(),
      visited_on: z.string(),
      outcome: z.string(),
      note: z.string(),
      created_at: z.string(),
      by_name: z.string().nullable(),
      by_me: z.boolean().nullable(),
    }),
  ),
});
export type FieldVisits = z.infer<typeof visitsSchema>;

class VisitError extends Error {}

const key = (sellerId: string) => ["admin-field-visits", sellerId] as const;

async function fetchVisits(sellerId: string): Promise<FieldVisits> {
  const { data, error } = await supabase
    .schema("api")
    .rpc("admin_field_visits", { p_seller_id: sellerId });
  if (error) throw new VisitError(error.message);
  return visitsSchema.parse(data);
}

async function addVisit(args: {
  sellerId: string;
  date: string;
  outcome: string;
  note: string;
}): Promise<FieldVisits> {
  const { data, error } = await supabase.schema("api").rpc("admin_field_visit_add", {
    p_seller_id: args.sellerId,
    p_visited_on: args.date,
    p_outcome: args.outcome,
    p_note: args.note,
  });
  if (error) throw new VisitError(error.message);
  return visitsSchema.parse(data);
}

function errorKey(e: unknown): "forbidden" | "invalid" | "notAvailable" | "network" {
  const m = e instanceof Error ? e.message : "";
  if (m === "forbidden" || m === "not_authenticated") return "forbidden";
  if (m === "invalid_input") return "invalid";
  if (m === "invalid_state" || m === "not_found") return "notAvailable";
  return "network";
}

/** Today in India (the server checks the date against IST), as yyyy-mm-dd. */
export function todayIst(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

export function FieldVisitsPanel({ sellerId }: { sellerId: string }) {
  const t = useTranslations("adminWave3Ops");
  const qc = useQueryClient();
  const done = useDoneToast();
  const q = useQuery({
    queryKey: key(sellerId),
    queryFn: () => fetchVisits(sellerId),
    retry: (count, err) => !["forbidden", "not_found"].includes(err.message) && count < 1,
  });
  const [date, setDate] = useState(() => todayIst());
  const [outcome, setOutcome] = useState<string>("ok");
  const [note, setNote] = useState("");
  const [showError, setShowError] = useState(false);
  const add = useMutation({
    mutationFn: addVisit,
    onSuccess: (data) => {
      done("sellers.visitRecorded");
      qc.setQueryData(key(sellerId), data);
      setNote("");
      setShowError(false);
    },
  });

  if (q.isPending) return <Skeleton className="h-32 w-full" />;
  if (q.isError)
    return q.error.message === "forbidden" ? null : (
      <Alert variant="error">{t("fieldVisits.loadError")}</Alert>
    );

  const noteShort = note.trim().length < NOTE_MIN;
  const submit = () => {
    if (noteShort || !date) return setShowError(true);
    add.mutate({ sellerId, date, outcome, note: note.trim() });
  };

  return (
    <Card className="space-y-3 p-4">
      <section aria-labelledby="field-visits-heading" className="space-y-3">
        <h2 id="field-visits-heading" className="text-base font-semibold">
          {t("fieldVisits.heading")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("fieldVisits.advisory")}</p>
        {q.data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("fieldVisits.empty")}</p>
        ) : (
          <ul className="space-y-2">
            {q.data.items.map((v) => (
              <li key={v.id} className="rounded-md border border-border p-3 text-sm">
                <p className="font-medium">
                  {v.visited_on} · {t(`fieldVisits.outcomes.${v.outcome}`)}
                </p>
                <p className="whitespace-pre-wrap">{v.note}</p>
                <p className="text-xs text-muted-foreground">
                  {t("fieldVisits.loggedBy", { name: v.by_name ?? "-" })}
                </p>
              </li>
            ))}
          </ul>
        )}
        {q.data.can_add === true ? (
          <form
            className="space-y-3"
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <h3 className="text-sm font-semibold">{t("fieldVisits.addHeading")}</h3>
            <Field label={t("fieldVisits.date")} required>
              {(c) => (
                <Input
                  {...c}
                  type="date"
                  value={date}
                  max={todayIst()}
                  onChange={(e) => setDate(e.target.value)}
                />
              )}
            </Field>
            <Field label={t("fieldVisits.outcome")} required>
              {(c) => (
                <Select {...c} value={outcome} onChange={(e) => setOutcome(e.target.value)}>
                  {VISIT_OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      {t(`fieldVisits.outcomes.${o}`)}
                    </option>
                  ))}
                </Select>
              )}
            </Field>
            <Field
              label={t("fieldVisits.note")}
              hint={t("fieldVisits.noteHint", { min: NOTE_MIN, max: NOTE_MAX })}
              error={
                showError && noteShort ? t("fieldVisits.noteShort", { min: NOTE_MIN }) : undefined
              }
              required
            >
              {(c) => (
                <Textarea
                  {...c}
                  value={note}
                  maxLength={NOTE_MAX}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </Field>
            {add.isError ? (
              <Alert variant="error">{t(`fieldVisits.errors.${errorKey(add.error)}`)}</Alert>
            ) : null}
            <Button type="submit" disabled={add.isPending}>
              {t("fieldVisits.save")}
            </Button>
          </form>
        ) : null}
      </section>
    </Card>
  );
}
