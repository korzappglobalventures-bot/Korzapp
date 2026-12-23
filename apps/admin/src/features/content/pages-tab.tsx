import {
  Alert,
  Button,
  Card,
  ConfirmDialog,
  Field,
  Input,
  Skeleton,
  StatusChip,
  Textarea,
  cn,
  formatDate,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskQueryError } from "../shell/admin-page";
import { contentErrorKey } from "./errors";
import { useDiscardDraft, usePage, usePages, usePublishDraft, useSaveDraft } from "./hooks";
import { PAGE_KEYS, type PageDetail, type PageLocale } from "./schema";

function Editor({ page, onClose }: { page: PageDetail; onClose: () => void }) {
  const t = useTranslations("adminContent");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const save = useSaveDraft();
  const discard = useDiscardDraft();
  const publish = usePublishDraft();
  const start = page.draft ?? page.published;
  const [title, setTitle] = useState(start?.title ?? "");
  const [body, setBody] = useState(start?.body ?? "");
  const [done, setDone] = useState<"saved" | "published" | "discarded" | null>(null);
  const [confirm, setConfirm] = useState<"publish" | "discard" | null>(null);
  const [bad, setBad] = useState(false);
  const draft = page.draft;
  const busy = save.isPending || discard.isPending || publish.isPending;
  const err = save.error ?? discard.error ?? publish.error;

  const onSave = async () => {
    setDone(null);
    if (title.trim() === "" || body.trim() === "") {
      setBad(true);
      return;
    }
    setBad(false);
    try {
      await save.mutateAsync({
        key: page.page_key,
        locale: page.locale,
        title: title.trim(),
        body,
        rev: draft?.rev ?? null,
      });
      setDone("saved");
    } catch {
      /* shown below */
    }
  };
  const onConfirm = async () => {
    if (!confirm || !draft) return;
    try {
      if (confirm === "publish")
        await publish.mutateAsync({
          key: page.page_key,
          locale: page.locale,
          version: draft.version,
        });
      else await discard.mutateAsync({ key: page.page_key, locale: page.locale, rev: draft.rev });
      setDone(confirm === "publish" ? "published" : "discarded");
      setConfirm(null);
    } catch {
      setConfirm(null);
    }
  };
  const lang = t(`lang.${page.locale}` as never);

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">
          {t(`pages.${page.page_key}` as never)} · {lang}
        </h2>
        <Button variant="outline" onClick={onClose}>
          {t("editor.close")}
        </Button>
      </div>
      <p className="text-sm text-muted-foreground">{t("editor.legalNote")}</p>
      {page.published ? (
        <p className="text-sm">
          {t("editor.published", {
            version: page.published.version,
            date: formatDateTime(page.published.published_at, locale),
          })}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t("editor.notPublished")}</p>
      )}
      {draft ? (
        <Alert variant="info">
          {draft.mine
            ? t("editor.draftMine", { version: draft.version })
            : t("editor.draftOther", { version: draft.version, name: draft.edited_by ?? "-" })}
        </Alert>
      ) : page.published ? (
        <Alert variant="info">{t("editor.startFromPublished")}</Alert>
      ) : null}
      {done ? <Alert variant="success">{t(`editor.done.${done}` as never)}</Alert> : null}
      {err ? <Alert variant="error">{t(`errors.${contentErrorKey(err)}` as never)}</Alert> : null}
      <Field
        label={t("editor.title")}
        required
        {...(bad && title.trim() === "" ? { error: t("editor.required") } : {})}
      >
        {(control) => (
          <Input
            {...control}
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("editor.body")}
        hint={t("editor.bodyHint")}
        required
        {...(bad && body.trim() === "" ? { error: t("editor.required") } : {})}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={14}
            maxLength={60000}
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void onSave()}>
          {save.isPending ? t("working") : t("editor.save")}
        </Button>
        {draft ? (
          <>
            <Button
              variant="outline"
              disabled={busy || draft.mine}
              onClick={() => setConfirm("publish")}
            >
              {t("editor.publish")}
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => setConfirm("discard")}>
              {t("editor.discard")}
            </Button>
          </>
        ) : null}
      </div>
      {draft?.mine ? (
        <p className="text-sm text-muted-foreground">{t("editor.needsOther")}</p>
      ) : null}
      {page.history.length > 0 ? (
        <div className="space-y-1">
          <h3 className="text-sm font-semibold">{t("editor.history")}</h3>
          <ul className="space-y-1 text-sm">
            {page.history.map((h) => (
              <li key={h.version} className="text-muted-foreground">
                {t("editor.historyRow", {
                  version: h.version,
                  status: t(`editor.status.${h.status}` as never),
                })}
                {h.published_at ? ` · ${formatDateTime(h.published_at, locale)}` : ""}
                {h.published_by ? ` · ${h.published_by}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <ConfirmDialog
        open={confirm !== null}
        onOpenChange={(o) => (o ? undefined : setConfirm(null))}
        title={confirm ? t(`editor.confirm.${confirm}.title` as never) : ""}
        description={confirm ? t(`editor.confirm.${confirm}.body` as never) : ""}
        confirmLabel={confirm ? t(`editor.confirm.${confirm}.action` as never) : ""}
        pendingLabel={t("working")}
        cancelLabel={t("cancel")}
        tone={confirm === "discard" ? "destructive" : "default"}
        pending={busy}
        onConfirm={() => void onConfirm()}
      />
    </Card>
  );
}

function Open({
  pageKey,
  locale,
  onClose,
}: {
  pageKey: string;
  locale: PageLocale;
  onClose: () => void;
}) {
  const t = useTranslations("adminContent");
  const q = usePage(pageKey, locale);
  if (q.isError)
    return (
      <Card className="p-4">
        <DeskQueryError
          error={q.error}
          title={t("pageLoadError")}
          onRetry={() => void q.refetch()}
          retrying={q.isFetching}
        />
        <div className="flex justify-center">
          <Button variant="ghost" onClick={onClose}>
            {t("editor.close")}
          </Button>
        </div>
      </Card>
    );
  if (q.isPending) return <Skeleton className="h-48 w-full" aria-busy="true" />;
  // remount when the draft changes under us, so the fields follow the saved text
  return (
    <Editor
      key={`${q.data.draft?.rev ?? "p"}-${q.data.published?.version ?? 0}`}
      page={q.data}
      onClose={onClose}
    />
  );
}

/** The six static and legal pages, each in English and Hindi: write a draft, a different person publishes it (migration 0207). */
export function PagesTab() {
  const t = useTranslations("adminContent");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = usePages();
  const showSkeleton = useDelayed(q.isPending);
  const [open, setOpen] = useState<{ key: string; locale: PageLocale } | null>(null);

  if (q.isError) {
    return (
      <DeskQueryError
        error={q.error}
        title={t("errorTitle")}
        onRetry={() => void q.refetch()}
        retrying={q.isFetching}
      />
    );
  }
  if (q.isPending)
    return (
      <Skeleton className={cn("h-96 w-full", !showSkeleton && "invisible")} aria-busy="true" />
    );
  const rows = q.data;

  /** One language of one page: a status chip and its version line; the whole cell opens the editor (admin-platform-21). */
  const cell = (key: (typeof PAGE_KEYS)[number], loc: PageLocale) => {
    const r = rows.find((x) => x.page_key === key && x.locale === loc);
    const name = t(`pages.${key}` as never);
    const lang = t(`lang.${loc}` as never);
    return (
      <button
        type="button"
        onClick={() => setOpen({ key, locale: loc })}
        className="flex min-h-11 w-full flex-col items-start gap-1 rounded-md px-2 py-1.5 text-left hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        {/* The visible status words stay part of the name (WCAG 2.5.3); the page and language come first. */}
        <span className="sr-only">{t("row.openLabel", { page: name, lang })}: </span>
        <StatusChip
          machine="content_page"
          status={r?.published ? "published" : "draft"}
          label={r?.published ? t("row.publishedShort") : t("row.notPublished")}
        />
        <span className="text-sm text-muted-foreground">
          {r?.published
            ? t("row.published", {
                version: r.published.version,
                date: formatDate(r.published.published_at, locale),
              })
            : null}
          {r?.published && r.draft ? " · " : null}
          {r?.draft
            ? t("row.draft", { version: r.draft.version, name: r.draft.edited_by ?? "—" })
            : null}
        </span>
      </button>
    );
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("pagesIntro")}</p>
      <Card className="overflow-x-auto">
        <table className="w-full text-sm">
          <caption className="sr-only">{t("table.caption")}</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="px-3 py-2 font-medium">
                {t("table.page")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("lang.en")}
              </th>
              <th scope="col" className="px-3 py-2 font-medium">
                {t("lang.hi")}
              </th>
            </tr>
          </thead>
          <tbody>
            {PAGE_KEYS.map((key) => (
              <tr key={key} className="border-b border-border last:border-0">
                <th scope="row" className="px-3 py-2 text-left align-top font-medium">
                  {t(`pages.${key}` as never)}
                </th>
                <td className="px-1 py-1 align-top">{cell(key, "en")}</td>
                <td className="px-1 py-1 align-top">{cell(key, "hi")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      {open ? (
        <Open
          key={`${open.key}-${open.locale}`}
          pageKey={open.key}
          locale={open.locale}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}
