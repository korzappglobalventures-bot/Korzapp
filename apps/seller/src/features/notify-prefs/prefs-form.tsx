import { Alert, Button, Card, Skeleton, useDelayed } from "@korza/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { fetchPrefs, savePrefs } from "./api";
import { errorKey, initialRows, type Channel, type Prefs, type Row } from "./schema";

function Form({ prefs }: { prefs: Prefs }) {
  const t = useTranslations("notifyPrefs");
  const qc = useQueryClient();
  const [rows, setRows] = useState<Row[]>(() => initialRows(prefs));
  const save = useMutation({
    mutationFn: (c: Channel[]) => savePrefs(c),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["notify-prefs"] }),
  });
  const chosen = rows.filter((r) => r.on);
  const usable = (c: Channel) => (c === "email" ? prefs.has_email : prefs.has_phone);
  const move = (i: number, d: -1 | 1) =>
    setRows((r) => {
      const j = i + d;
      if (j < 0 || j >= r.length) return r;
      const next = [...r];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
  const toggle = (i: number) =>
    setRows((r) => r.map((x, k) => (k === i ? { ...x, on: !x.on } : x)));

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-lg font-semibold">{t("heading")}</h2>
      <p className="text-sm text-muted-foreground">{t("hint")}</p>
      <ol>
        {rows.map((r, i) => {
          const name = t(`channel.${r.channel}`);
          return (
            <li
              key={r.channel}
              className="flex flex-wrap items-center justify-between gap-3 border-b border-border py-3 last:border-b-0"
            >
              <label className="flex min-h-12 items-center gap-3">
                <input
                  type="checkbox"
                  className="size-6"
                  checked={r.on}
                  onChange={() => toggle(i)}
                  aria-label={t("use", { channel: name })}
                />
                <span className="flex flex-col">
                  <span className="font-medium">{name}</span>
                  {!usable(r.channel) ? (
                    <span className="text-sm text-muted-foreground">
                      {r.channel === "email" ? t("needEmail") : t("needPhone")}
                    </span>
                  ) : null}
                  {r.on ? (
                    <span className="text-sm text-muted-foreground">
                      {t("position", { n: chosen.indexOf(r) + 1, total: chosen.length })}
                    </span>
                  ) : null}
                </span>
              </label>
              <span className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  aria-label={t("moveUp", { channel: name })}
                >
                  ↑
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={i === rows.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label={t("moveDown", { channel: name })}
                >
                  ↓
                </Button>
              </span>
            </li>
          );
        })}
      </ol>
      <p className="text-sm text-muted-foreground">{t("savedNote")}</p>
      {chosen.length === 0 ? <Alert variant="error">{t("errors.atLeastOne")}</Alert> : null}
      {save.isError ? (
        <Alert variant="error">{t(`errors.${errorKey(save.error.message)}`)}</Alert>
      ) : null}
      {save.isSuccess ? (
        <p role="status" className="text-sm">
          {t("saved")}
        </p>
      ) : null}
      <Button
        type="button"
        disabled={chosen.length === 0 || save.isPending}
        onClick={() => save.mutate(chosen.map((r) => r.channel))}
      >
        {save.isPending ? t("saving") : t("save")}
      </Button>
      <p className="text-sm text-muted-foreground">{t("marketing")}</p>
    </Card>
  );
}

export function PrefsForm() {
  const t = useTranslations("notifyPrefs");
  const q = useQuery({ queryKey: ["notify-prefs"], queryFn: fetchPrefs, retry: false });
  const showSkeleton = useDelayed(q.isPending);
  if (q.isPending) return showSkeleton ? <Skeleton className="h-64 w-full" /> : null;
  if (q.isError) return <Alert variant="error">{t("errors.generic")}</Alert>;
  return <Form prefs={q.data} />;
}
