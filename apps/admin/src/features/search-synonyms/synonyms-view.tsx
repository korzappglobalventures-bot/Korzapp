import {
  Alert,
  Button,
  Card,
  Checkbox,
  ConfirmDialog,
  EmptyState,
  Field,
  Input,
  Select,
  Skeleton,
  Textarea,
  buttonVariants,
  formatDateTime,
  humaniseCode,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { CsvPanel } from "./csv-panel";
import {
  useDeleteSynonym,
  useExplain,
  usePreviewSynonym,
  useSaveSynonym,
  useSetReviewed,
  useRestoreSynonym,
  useSynonymHistory,
  useSynonyms,
} from "./hooks";
import { REASON_MAX, checkForm, mapSynonymError, parseEquivalents } from "./model";
import type { LocaleFilter, Preview, ReviewFilter, Synonym } from "./schema";

/** A small label. Words carry the meaning; the colour only helps. */
function Chip({ tone, children }: { tone: "neutral" | "good" | "warn"; children: string }) {
  const cls =
    tone === "good"
      ? "border-success/50 bg-success/10"
      : tone === "warn"
        ? "border-destructive/40 bg-destructive/5"
        : "border-border bg-muted";
  return (
    <span className={`inline-flex rounded-md border px-2 py-0.5 text-xs font-medium ${cls}`}>
      {children}
    </span>
  );
}

function ErrorLine({ error }: { error: unknown }) {
  const t = useTranslations("adminSearchSynonyms");
  if (!error) return null;
  return <Alert variant="error">{t(`errors.${mapSynonymError(error)}`)}</Alert>;
}

/** Type a search the way a shopper would and see how the engine reads it. */
function ExplainPanel() {
  const t = useTranslations("adminSearchSynonyms");
  const explain = useExplain();
  const [q, setQ] = useState("");
  const data = explain.data;
  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{t("explain.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("explain.intro")}</p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim() !== "") explain.mutate(q.trim());
        }}
      >
        <div className="min-w-56 flex-1">
          <Field label={t("explain.label")}>
            {(c) => (
              <Input {...c} value={q} maxLength={100} onChange={(e) => setQ(e.target.value)} />
            )}
          </Field>
        </div>
        <Button type="submit" disabled={explain.isPending || q.trim() === ""}>
          {t("explain.run")}
        </Button>
      </form>
      <ErrorLine error={explain.error} />
      {data ? (
        <div className="space-y-2 text-sm">
          <p>
            <span className="text-muted-foreground">{t("explain.key")}: </span>
            <code>{data.key}</code>
          </p>
          <p>
            <span className="text-muted-foreground">{t("explain.expanded")}: </span>
            <code className="break-words">{data.expanded ?? "-"}</code>
          </p>
          {data.items.length === 0 ? (
            <p className="text-muted-foreground">{t("explain.none")}</p>
          ) : (
            <ol className="list-decimal space-y-0.5 pl-5">
              {data.items.map((i) => (
                <li key={i.product_id}>
                  {i.title}
                  {i.category ? (
                    <span className="text-muted-foreground"> · {i.category}</span>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
          {data.has_more ? <p className="text-muted-foreground">{t("explain.more")}</p> : null}
        </div>
      ) : null}
    </Card>
  );
}

function PreviewBlock({ preview }: { preview: Preview }) {
  const t = useTranslations("adminSearchSynonyms");
  return (
    <div className="space-y-2 rounded-md border border-border p-3 text-sm">
      <p className="font-medium">{t("preview.title", { n: preview.live_products })}</p>
      <ul className="space-y-0.5">
        {preview.words.map((w, i) => (
          <li key={`${w.word}-${i}`}>
            <span className="font-medium">{w.word}</span>
            <span className="text-muted-foreground">
              {" "}
              ({w.key}) · {t("preview.products", { n: w.products })}
            </span>
          </li>
        ))}
      </ul>
      {preview.warnings.map((w) => (
        <Alert key={w.code} variant="error">
          {w.code === "same_key_row"
            ? t("preview.sameKey", { term: w.term ?? "" })
            : t(`preview.${w.code === "very_common" ? "veryCommon" : "unknown"}`)}
        </Alert>
      ))}
    </div>
  );
}

/** Create (no `row`) or edit one synonym. A save without the "checked" tick clears an earlier tick: the words changed. */
function EditorCard({ row, onDone }: { row: Synonym | null; onDone: () => void }) {
  const t = useTranslations("adminSearchSynonyms");
  const save = useSaveSynonym();
  const previewM = usePreviewSynonym();
  const [term, setTerm] = useState(row?.term ?? "");
  const [locale, setLocale] = useState<"hi" | "en">(row?.locale ?? "hi");
  const [words, setWords] = useState((row?.equivalents ?? []).join("\n"));
  const [reviewed, setReviewed] = useState(row?.reviewed ?? false);
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const equivalents = parseEquivalents(words);
  const problem = checkForm(term, equivalents);
  const submit = () => {
    setShowErrors(true);
    if (problem !== "ok") return;
    save.mutate(
      {
        id: row?.id ?? null,
        expectedVersion: row?.version ?? null,
        term,
        equivalents,
        locale,
        reviewed,
        reason,
      },
      { onSuccess: onDone },
    );
  };
  const err = save.error;
  return (
    <Card className="space-y-3 p-4" aria-label={row ? t("editor.edit") : t("editor.add")}>
      <h2 className="text-base font-semibold">{row ? t("editor.edit") : t("editor.add")}</h2>
      <ErrorLine error={err} />
      <div className="grid gap-3 md:grid-cols-2">
        <Field
          label={t("editor.term")}
          hint={t("editor.termHint")}
          error={
            showErrors && ["termEmpty", "termLong", "termWords"].includes(problem)
              ? t(`editor.check.${problem}`)
              : undefined
          }
          required
        >
          {(c) => (
            <Input {...c} value={term} maxLength={80} onChange={(e) => setTerm(e.target.value)} />
          )}
        </Field>
        <Field label={t("editor.language")}>
          {(c) => (
            <Select
              {...c}
              value={locale}
              onChange={(e) => setLocale(e.target.value as "hi" | "en")}
            >
              <option value="hi">{t("language.hi")}</option>
              <option value="en">{t("language.en")}</option>
            </Select>
          )}
        </Field>
      </div>
      <Field
        label={t("editor.equivalents")}
        hint={t("editor.equivalentsHint")}
        error={
          showErrors && ["noEquivalents", "tooMany", "wordLong"].includes(problem)
            ? t(`editor.check.${problem}`)
            : undefined
        }
        required
      >
        {(c) => (
          <Textarea {...c} rows={5} value={words} onChange={(e) => setWords(e.target.value)} />
        )}
      </Field>
      <Checkbox
        label={t("editor.reviewed")}
        checked={reviewed}
        onChange={(e) => setReviewed(e.target.checked)}
      />
      <Field label={t("editor.reason")} hint={t("editor.reasonHint")}>
        {(c) => (
          <Input
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
      <ErrorLine error={previewM.error} />
      {previewM.data ? <PreviewBlock preview={previewM.data} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={save.isPending} onClick={submit}>
          {save.isPending ? t("editor.saving") : t("editor.save")}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={previewM.isPending || problem !== "ok"}
          onClick={() => previewM.mutate({ term, equivalents, locale, id: row?.id ?? null })}
        >
          {t("editor.check.run")}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          {t("editor.cancel")}
        </Button>
      </div>
    </Card>
  );
}

function DeleteDialog({ row, onClose }: { row: Synonym | null; onClose: () => void }) {
  const t = useTranslations("adminSearchSynonyms");
  const del = useDeleteSynonym();
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  return (
    <ConfirmDialog
      open={row !== null}
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      title={t("delete.title", { term: row?.term ?? "" })}
      description={t("delete.body")}
      confirmLabel={t("delete.confirm")}
      cancelLabel={t("editor.cancel")}
      tone="destructive"
      pending={del.isPending}
      error={del.error ? t(`errors.${mapSynonymError(del.error)}`) : null}
      onConfirm={() => {
        if (!row) return;
        if (reason.trim() === "") {
          setShowErrors(true);
          return;
        }
        del.mutate(
          { id: row.id, expectedVersion: row.version, reason: reason.trim() },
          { onSuccess: onClose },
        );
      }}
    >
      <Field
        label={t("delete.reason")}
        error={showErrors && reason.trim() === "" ? t("delete.reasonRequired") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function Row({
  row,
  onEdit,
  onDelete,
}: {
  row: Synonym;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const t = useTranslations("adminSearchSynonyms");
  const locale = useLocale() as "en" | "hi";
  const setReviewed = useSetReviewed();
  return (
    <li className="space-y-1 rounded-md border border-border p-3" aria-label={row.term}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-medium">{row.term}</span>
        <Chip tone="neutral">{t(`language.${row.locale}`)}</Chip>
        <Chip tone={row.reviewed ? "good" : "warn"}>
          {row.reviewed ? t("row.checked") : t("row.unchecked")}
        </Chip>
        {row.source === "staff" ? <Chip tone="neutral">{t("row.staff")}</Chip> : null}
      </div>
      <p className="text-sm">{row.equivalents.join(" · ")}</p>
      <p className="text-xs text-muted-foreground">
        {t("row.updated", { at: formatDateTime(row.updated_at, locale) })}
      </p>
      <ErrorLine error={setReviewed.error} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onEdit}>
          {t("row.edit")}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={setReviewed.isPending}
          onClick={() => setReviewed.mutate({ id: row.id, reviewed: !row.reviewed })}
        >
          {row.reviewed ? t("row.untick") : t("row.tick")}
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDelete}>
          {t("row.delete")}
        </Button>
      </div>
    </li>
  );
}

type HistoryItem = NonNullable<
  ReturnType<typeof useSynonymHistory>["data"]
>["pages"][number]["items"][number];

/** Put a synonym back to the words an earlier change replaced (migration 0245). One person, a reason, a version check on the server. */
function RestoreDialog({ item, onClose }: { item: HistoryItem | null; onClose: () => void }) {
  const t = useTranslations("adminSearchSynonyms");
  const w = useTranslations("adminWave3Ops");
  const restore = useRestoreSynonym();
  const [reason, setReason] = useState("");
  const [showErrors, setShowErrors] = useState(false);
  const before = item?.before && "term" in item.before ? item.before : null;
  return (
    <ConfirmDialog
      open={item !== null}
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      title={w("synonymRestore.title", { term: before?.term ?? "" })}
      description={w("synonymRestore.body", { words: before?.equivalents.join(", ") ?? "" })}
      confirmLabel={w("synonymRestore.confirm")}
      cancelLabel={t("editor.cancel")}
      pending={restore.isPending}
      error={
        restore.error
          ? mapSynonymError(restore.error) === "unchanged"
            ? w("synonymRestore.unchanged")
            : t(
                `errors.${mapSynonymError(restore.error) as Exclude<ReturnType<typeof mapSynonymError>, "unchanged">}`,
              )
          : null
      }
      onConfirm={() => {
        if (!item) return;
        if (reason.trim() === "") {
          setShowErrors(true);
          return;
        }
        restore.mutate(
          {
            historyId: item.id,
            expectedVersion: item.current_version ?? null,
            reason: reason.trim(),
          },
          { onSuccess: onClose },
        );
      }}
    >
      <Field
        label={w("synonymRestore.reason")}
        error={showErrors && reason.trim() === "" ? w("synonymRestore.reasonRequired") : undefined}
        required
      >
        {(c) => (
          <Textarea
            {...c}
            value={reason}
            maxLength={REASON_MAX}
            onChange={(e) => setReason(e.target.value)}
          />
        )}
      </Field>
    </ConfirmDialog>
  );
}

function HistoryList() {
  const t = useTranslations("adminSearchSynonyms");
  const locale = useLocale() as "en" | "hi";
  const w = useTranslations("adminWave3Ops");
  const q = useSynonymHistory(true);
  const [restoring, setRestoring] = useState<HistoryItem | null>(null);
  if (q.isLoading) return <Skeleton className="h-10 w-full" />;
  if (q.isError)
    return (
      <DeskQueryError
        error={q.error}
        title={t("historyLoadError")}
        headingLevel={3}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  if (items.length === 0)
    return <p className="text-sm text-muted-foreground">{t("history.empty")}</p>;
  return (
    <div className="space-y-2">
      <RestoreDialog
        key={restoring?.id ?? "none"}
        item={restoring}
        onClose={() => setRestoring(null)}
      />
      <ul className="space-y-1 text-sm">
        {items.map((h) => {
          const word =
            (h.after && "term" in h.after ? h.after.term : null) ??
            (h.before && "term" in h.before ? h.before.term : null);
          return (
            <li key={h.id} className="rounded-md border border-border p-2">
              <span className="tabular-nums text-muted-foreground">
                {formatDateTime(h.at, locale)}
              </span>
              {" · "}
              <span className="font-medium">
                {h.action === "search.synonym.restore"
                  ? w("synonymRestore.entry")
                  : t.has(`history.${h.action.replace("search.synonym.", "")}` as never)
                    ? t(`history.${h.action.replace("search.synonym.", "")}` as never)
                    : humaniseCode(h.action)}
              </span>
              {word ? (
                <>
                  {" "}
                  {" · "}
                  <span>{word}</span>
                </>
              ) : null}
              {" · "}
              <span>{h.by_me ? t("history.you") : t("history.colleague")}</span>
              {h.reason ? <p className="text-muted-foreground">{h.reason}</p> : null}
              {h.restorable ? (
                <div className="mt-1">
                  <Button type="button" size="sm" variant="outline" onClick={() => setRestoring(h)}>
                    {w("synonymRestore.button")}
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {q.hasNextPage ? (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            loading={q.isFetchingNextPage}
            onClick={() => void q.fetchNextPage()}
          >
            {t("more")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}

export function SynonymsView() {
  const t = useTranslations("adminSearchSynonyms");
  const [query, setQuery] = useState("");
  const [locale, setLocale] = useState<LocaleFilter>("");
  const [review, setReview] = useState<ReviewFilter>("all");
  const [editing, setEditing] = useState<Synonym | "new" | null>(null);
  const [deleting, setDeleting] = useState<Synonym | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const list = useSynonyms({ query, locale, review });
  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const total = list.data?.pages[0]?.total ?? 0;
  const filtered = query.trim() !== "" || locale !== "" || review !== "all";

  return (
    <div className="space-y-4">
      <Alert variant="info">{t("cacheNote")}</Alert>
      <ExplainPanel />
      {editing ? (
        <EditorCard
          key={editing === "new" ? "new" : `${editing.id}-${editing.version}`}
          row={editing === "new" ? null : editing}
          onDone={() => setEditing(null)}
        />
      ) : null}
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <Field label={t("filters.search")}>
              {(c) => (
                <Input
                  {...c}
                  value={query}
                  maxLength={60}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
            </Field>
          </div>
          <Field label={t("filters.language")}>
            {(c) => (
              <Select
                {...c}
                value={locale}
                onChange={(e) => setLocale(e.target.value as LocaleFilter)}
              >
                <option value="">{t("filters.any")}</option>
                <option value="hi">{t("language.hi")}</option>
                <option value="en">{t("language.en")}</option>
              </Select>
            )}
          </Field>
          <Field label={t("filters.review")}>
            {(c) => (
              <Select
                {...c}
                value={review}
                onChange={(e) => setReview(e.target.value as ReviewFilter)}
              >
                <option value="all">{t("filters.any")}</option>
                <option value="unreviewed">{t("filters.unreviewed")}</option>
                <option value="reviewed">{t("filters.reviewed")}</option>
              </Select>
            )}
          </Field>
          <Button type="button" onClick={() => setEditing("new")}>
            {t("editor.add")}
          </Button>
        </div>
        {list.isLoading ? <Skeleton className="h-24 w-full" /> : null}
        {list.isError ? (
          <DeskQueryError
            error={list.error}
            title={t("loadError")}
            onRetry={() => void list.refetch()}
            retrying={list.isFetching}
          />
        ) : null}
        {list.isSuccess ? (
          <>
            <p className="text-sm text-muted-foreground" role="status">
              {t("count", { n: total })}
            </p>
            {items.length === 0 ? (
              <EmptyState
                className="py-8"
                title={filtered ? t("empty") : t("emptyAll")}
                hint={filtered ? t("emptyHint") : t("emptyAllHint")}
                secondaryAction={
                  filtered ? (
                    <button
                      type="button"
                      className={buttonVariants({ variant: "outline" })}
                      onClick={() => {
                        setQuery("");
                        setLocale("");
                        setReview("all");
                      }}
                    >
                      {t("clearFilters")}
                    </button>
                  ) : undefined
                }
              />
            ) : (
              <ul className="space-y-2">
                {items.map((r) => (
                  <Row
                    key={r.id}
                    row={r}
                    onEdit={() => setEditing(r)}
                    onDelete={() => setDeleting(r)}
                  />
                ))}
              </ul>
            )}
            {list.hasNextPage ? (
              <div className="flex justify-center">
                <Button
                  type="button"
                  variant="outline"
                  loading={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  {t("more")}
                </Button>
              </div>
            ) : null}
          </>
        ) : null}
      </Card>
      <CsvPanel query={query} locale={locale} review={review} />
      <Card className="space-y-3 p-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">{t("history.title")}</h2>
          <Button type="button" variant="secondary" onClick={() => setShowHistory((v) => !v)}>
            {showHistory ? t("history.hide") : t("history.show")}
          </Button>
        </div>
        {showHistory ? <HistoryList /> : null}
      </Card>
      <DeleteDialog key={deleting?.id ?? "none"} row={deleting} onClose={() => setDeleting(null)} />
    </div>
  );
}
