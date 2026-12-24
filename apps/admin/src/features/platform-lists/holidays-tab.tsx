import {
  Alert,
  Button,
  Card,
  EmptyState,
  Field,
  FormMessage,
  Input,
  Skeleton,
  formatDate,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskLoadError } from "../shell/admin-page";
import { DeleteDialog } from "./delete-dialog";
import { listErrorKey } from "./errors";
import { useDeleteHoliday, useHolidays, useSaveHoliday } from "./hooks";
import type { Holiday } from "./schema";

/** The holiday calendar (migration 0255). Staff-entered dates. NOTHING reads it yet. */
export function HolidaysTab() {
  const t = useTranslations("wave3AdminCatalog");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const list = useHolidays();
  const save = useSaveHoliday();
  const del = useDeleteHoliday();
  const [editId, setEditId] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [bad, setBad] = useState<"date" | "name" | null>(null);
  const [deleting, setDeleting] = useState<Holiday | null>(null);
  const showSkeleton = useDelayed(list.isPending);

  const reset = () => (setEditId(null), setDate(""), setName(""), setNote(""));
  const submit = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return setBad("date");
    if (name.trim().length < 2) return setBad("name");
    setBad(null);
    save.mutate({ id: editId, onDate: date, name, note }, { onSuccess: reset });
  };
  const edit = (h: Holiday) => (
    setEditId(h.id),
    setDate(h.on_date),
    setName(h.name),
    setNote(h.note ?? "")
  );

  return (
    <div className="space-y-4">
      <Alert variant="info">{t("holidays.intro")}</Alert>
      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">
          {editId ? t("holidays.editTitle") : t("holidays.addTitle")}
        </h2>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={t("holidays.date")}
            error={bad === "date" ? t("holidays.dateRequired") : undefined}
            required
          >
            {(c) => (
              <Input {...c} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            )}
          </Field>
          <Field
            label={t("holidays.name")}
            error={bad === "name" ? t("holidays.nameRequired") : undefined}
            required
          >
            {(c) => (
              <Input {...c} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            )}
          </Field>
          <Field label={t("holidays.note")} hint={t("holidays.noteHint")}>
            {(c) => (
              <Input
                {...c}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {save.error ? (
            <FormMessage tone="error">
              {t(`platformLists.errors.${listErrorKey(save.error)}` as never)}
            </FormMessage>
          ) : null}
          <div className="flex gap-2">
            <Button type="submit" loading={save.isPending}>
              {editId ? t("holidays.saveEdit") : t("holidays.add")}
            </Button>
            {editId ? (
              <Button type="button" variant="outline" onClick={reset}>
                {t("platformLists.cancel")}
              </Button>
            ) : null}
          </div>
        </form>
      </Card>
      {list.isError ? (
        <DeskLoadError
          title={t("holidays.errorTitle")}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.isPending ? (
        <div aria-busy="true" className="space-y-2">
          {showSkeleton ? <Skeleton className="h-14 w-full" /> : null}
        </div>
      ) : list.data.items.length === 0 ? (
        <EmptyState title={t("holidays.empty")} hint={t("holidays.emptyHint")} />
      ) : (
        <ul className="space-y-2">
          {list.data.items.map((h) => (
            <li
              key={h.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
            >
              <div className="min-w-0">
                <p className="font-medium [overflow-wrap:anywhere]">{h.name}</p>
                <p className="text-sm text-muted-foreground">
                  {formatDate(h.on_date, locale)}
                  {h.note ? ` · ${h.note}` : ""}
                </p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => edit(h)}>
                  {t("platformLists.edit")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setDeleting(h)}>
                  {t("platformLists.delete")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {deleting ? (
        <DeleteDialog
          title={t("holidays.deleteTitle", { name: deleting.name })}
          pending={del.isPending}
          error={del.error}
          onClose={() => setDeleting(null)}
          onDelete={(reason) => del.mutateAsync({ id: deleting.id, reason })}
        />
      ) : null}
    </div>
  );
}
