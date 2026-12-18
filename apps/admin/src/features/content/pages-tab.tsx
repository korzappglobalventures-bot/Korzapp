import {
  Alert,
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Card,
  EmptyState,
  Field,
  Input,
  Skeleton,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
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

  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold">
          {t(`pages.${page.page_key}` as never)} · {page.locale.toUpperCase()}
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
      <AlertDialog
        open={confirm !== null}
        onOpenChange={(o) => (o || busy ? undefined : setConfirm(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm ? t(`editor.confirm.${confirm}.title` as never) : ""}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {confirm ? t(`editor.confirm.${confirm}.body` as never) : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void onConfirm();
              }}
            >
              {busy ? t("working") : t("confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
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
      <EmptyState
        role="alert"
        title={t("errorTitle")}
        action={<Button onClick={onClose}>{t("editor.close")}</Button>}
      />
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
      <EmptyState
        role="alert"
        title={t("errorTitle")}
        hint={q.error.message === "forbidden" ? t("errors.forbidden") : t("errorHint")}
        {...(q.error.message === "forbidden"
          ? {}
          : { action: <Button onClick={() => void q.refetch()}>{t("retry")}</Button> })}
      />
    );
  }
  if (q.isPending)
    return showSkeleton ? <Skeleton className="h-40 w-full" aria-busy="true" /> : null;
  const rows = q.data;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("pagesIntro")}</p>
      <ul className="space-y-2">
        {PAGE_KEYS.map((key) => (
          <li key={key}>
            <Card className="space-y-2 p-3">
              <p className="font-medium">{t(`pages.${key}` as never)}</p>
              {(["en", "hi"] as const).map((loc) => {
                const r = rows.find((x) => x.page_key === key && x.locale === loc);
                return (
                  <div
                    key={loc}
                    className="flex flex-wrap items-center justify-between gap-2 text-sm"
                  >
                    <span>
                      <span className="mr-2 font-medium">{loc.toUpperCase()}</span>
                      {r?.published
                        ? t("row.published", {
                            version: r.published.version,
                            date: formatDateTime(r.published.published_at, locale),
                          })
                        : t("row.notPublished")}
                      {r?.draft
                        ? ` · ${t("row.draft", { version: r.draft.version, name: r.draft.edited_by ?? "-" })}`
                        : ""}
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`${t("row.open")} ${t(`pages.${key}` as never)} ${loc.toUpperCase()}`}
                      onClick={() => setOpen({ key, locale: loc })}
                    >
                      {t("row.open")}
                    </Button>
                  </div>
                );
              })}
            </Card>
          </li>
        ))}
      </ul>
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
