import {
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
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  PaginationNav,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  StatusChip,
  Textarea,
  buttonVariants,
  cn,
  formatDateTime,
} from "@korza/ui";
import { useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import {
  listContentPages,
  listFaqs,
  listNotificationTemplates,
  type ContentPageKey,
  type ContentPageVersion,
  type FaqRow,
  type NotificationTemplate,
} from "./mock";

const LOCALE = "en" as const;
const SECTIONS = ["pages", "faqs", "templates"] as const;
type Section = (typeof SECTIONS)[number];
const PAGE_SIZE = 5;

function pillClass(active: boolean) {
  return cn(
    "min-h-11 content-center rounded-full border px-4 text-sm font-medium",
    active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-background",
  );
}

/** The mandatory-reason confirmation shared across every desk's ConfirmActionDialog
 * (docs/DESIGN.md section 3.7), used here for "Publish Version". */
function ConfirmActionDialog({
  open,
  title,
  description,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: ReactNode;
  description?: ReactNode;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const t = useTranslations("adminContent");
  const [reason, setReason] = useState("");
  const [showError, setShowError] = useState(false);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          onCancel();
          setReason("");
          setShowError(false);
        }
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description ? <AlertDialogDescription>{description}</AlertDialogDescription> : null}
        </AlertDialogHeader>
        <Field
          label={t("reasonLabel")}
          error={showError ? t("reasonRequired") : undefined}
          required
        >
          {(c) => (
            <Textarea
              {...c}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                setShowError(false);
              }}
            />
          )}
        </Field>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
          <AlertDialogAction
            onClick={(e) => {
              const trimmed = reason.trim();
              if (trimmed === "") {
                e.preventDefault();
                setShowError(true);
                return;
              }
              onConfirm(trimmed);
              setReason("");
              setShowError(false);
            }}
          >
            {t("confirm")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function PagesSection() {
  const t = useTranslations("adminContent");
  const [pages, setPages] = useState<ContentPageVersion[]>(() => listContentPages());
  const [editKey, setEditKey] = useState<ContentPageKey | null>(null);
  const [publishKey, setPublishKey] = useState<ContentPageKey | null>(null);
  const [draftBody, setDraftBody] = useState("");

  const editing = pages.find((p) => p.pageKey === editKey);
  const publishing = pages.find((p) => p.pageKey === publishKey);

  return (
    <div className="space-y-3">
      <table className="hidden w-full text-left text-sm md:block">
        <thead>
          <tr className="border-b">
            <th className="px-3 py-2">{t("pages.columns.page")}</th>
            <th className="px-3 py-2">{t("pages.columns.version")}</th>
            <th className="px-3 py-2">{t("pages.columns.status")}</th>
            <th className="px-3 py-2">{t("pages.columns.updatedAt")}</th>
            <th className="px-3 py-2">{t("pages.columns.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {pages.map((p) => (
            <tr key={p.id} className="border-b">
              <td className="px-3 py-2">{t(`pages.pageKey.${p.pageKey}`)}</td>
              <td className="px-3 py-2 tabular-nums">{p.version}</td>
              <td className="px-3 py-2">
                <StatusChip
                  machine="content_page"
                  status={p.status}
                  label={t(`pages.status.${p.status}`)}
                />
              </td>
              <td className="px-3 py-2 tabular-nums">{formatDateTime(p.updatedAt, LOCALE)}</td>
              <td className="px-3 py-2">
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setEditKey(p.pageKey);
                      setDraftBody(p.body);
                    }}
                  >
                    {t("pages.actions.edit")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={p.status === "published"}
                    onClick={() => setPublishKey(p.pageKey)}
                  >
                    {t("pages.actions.publish")}
                  </Button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="space-y-2 md:hidden">
        {pages.map((p) => (
          <li key={p.id}>
            <Card className="space-y-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="font-medium">{t(`pages.pageKey.${p.pageKey}`)}</p>
                <StatusChip
                  machine="content_page"
                  status={p.status}
                  label={t(`pages.status.${p.status}`)}
                />
              </div>
              <p className="text-sm text-muted-foreground">
                {t("pages.columns.version")}: {p.version} · {formatDateTime(p.updatedAt, LOCALE)}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setEditKey(p.pageKey);
                    setDraftBody(p.body);
                  }}
                >
                  {t("pages.actions.edit")}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={p.status === "published"}
                  onClick={() => setPublishKey(p.pageKey)}
                >
                  {t("pages.actions.publish")}
                </Button>
              </div>
            </Card>
          </li>
        ))}
      </ul>

      <Dialog open={editKey !== null} onOpenChange={(next) => !next && setEditKey(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editing
                ? t("pages.editDialogTitle", { page: t(`pages.pageKey.${editing.pageKey}`) })
                : null}
            </DialogTitle>
          </DialogHeader>
          <Field label={t("pages.bodyLabel")} required>
            {(c) => (
              <Textarea
                {...c}
                rows={8}
                value={draftBody}
                onChange={(e) => setDraftBody(e.target.value)}
              />
            )}
          </Field>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditKey(null)}>
              {t("cancel")}
            </Button>
            <Button
              onClick={() => {
                setPages((prev) =>
                  prev.map((p) =>
                    p.pageKey === editKey
                      ? { ...p, body: draftBody, updatedAt: new Date().toISOString() }
                      : p,
                  ),
                );
                setEditKey(null);
              }}
            >
              {t("pages.saveDraft")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmActionDialog
        open={publishKey !== null}
        title={t("pages.publishConfirmTitle")}
        description={
          publishing
            ? t("pages.publishConfirmBody", { page: t(`pages.pageKey.${publishing.pageKey}`) })
            : undefined
        }
        onCancel={() => setPublishKey(null)}
        onConfirm={() => {
          setPages((prev) =>
            prev.map((p) =>
              p.pageKey === publishKey
                ? {
                    ...p,
                    status: "published",
                    version: p.version + 1,
                    updatedAt: new Date().toISOString(),
                  }
                : p,
            ),
          );
          setPublishKey(null);
        }}
      />
    </div>
  );
}

function FaqForm({
  initial,
  categories,
  onClose,
  onSaved,
}: {
  initial?: FaqRow | undefined;
  categories: string[];
  onClose: () => void;
  onSaved: (row: FaqRow) => void;
}) {
  const t = useTranslations("adminContent");
  const [category, setCategory] = useState(initial?.category ?? categories[0] ?? "");
  const [question, setQuestion] = useState(initial?.question ?? "");
  const [answer, setAnswer] = useState(initial?.answer ?? "");
  const [showError, setShowError] = useState(false);

  const canSubmit = category.trim() !== "" && question.trim() !== "" && answer.trim() !== "";

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSubmit) {
          setShowError(true);
          return;
        }
        onSaved({
          id: initial?.id ?? crypto.randomUUID(),
          category: category.trim(),
          question: question.trim(),
          answer: answer.trim(),
          updatedAt: new Date().toISOString(),
        });
        onClose();
      }}
    >
      <Field
        label={t("faqs.categoryLabel")}
        error={showError && category.trim() === "" ? t("faqs.categoryRequired") : undefined}
        required
      >
        {(c) => <Input {...c} value={category} onChange={(e) => setCategory(e.target.value)} />}
      </Field>
      <Field
        label={t("faqs.questionLabel")}
        error={showError && question.trim() === "" ? t("faqs.questionRequired") : undefined}
        required
      >
        {(c) => <Input {...c} value={question} onChange={(e) => setQuestion(e.target.value)} />}
      </Field>
      <Field
        label={t("faqs.answerLabel")}
        error={showError && answer.trim() === "" ? t("faqs.answerRequired") : undefined}
        required
      >
        {(c) => (
          <Textarea {...c} rows={4} value={answer} onChange={(e) => setAnswer(e.target.value)} />
        )}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("cancel")}
        </Button>
        <Button type="submit">{t("faqs.save")}</Button>
      </DialogFooter>
    </form>
  );
}

function FaqsSection() {
  const t = useTranslations("adminContent");
  const [faqs, setFaqs] = useState<FaqRow[]>(() => listFaqs());
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [page, setPage] = useState(1);
  const [dialogState, setDialogState] = useState<
    { mode: "add" } | { mode: "edit"; id: string } | null
  >(null);

  const categories = [...new Set(faqs.map((f) => f.category))].sort();
  const q = query.trim().toLowerCase();
  const filtered = faqs.filter((f) => {
    if (category && f.category !== category) return false;
    if (!q) return true;
    return f.question.toLowerCase().includes(q) || f.answer.toLowerCase().includes(q);
  });
  const offset = (page - 1) * PAGE_SIZE;
  const rows = filtered.slice(offset, offset + PAGE_SIZE);
  const total = filtered.length;
  const hasPrev = page > 1;
  const hasNext = offset + rows.length < total;
  const btn = (off: boolean) =>
    cn(
      buttonVariants({ variant: "outline", size: "sm" }),
      "min-h-11 md:min-h-9",
      off && "invisible",
    );

  const editingRow =
    dialogState?.mode === "edit" ? faqs.find((f) => f.id === dialogState.id) : undefined;

  return (
    <div className="space-y-3">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
        }}
      >
        <Field label={t("faqs.searchLabel")}>
          {(c) => (
            <Input
              {...c}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
            />
          )}
        </Field>
        <Field label={t("faqs.categoryFilterLabel")}>
          {(c) => (
            <select
              {...c}
              value={category ?? ""}
              onChange={(e) => {
                setCategory(e.target.value === "" ? undefined : e.target.value);
                setPage(1);
              }}
            >
              <option value="">{t("faqs.categoryAll")}</option>
              {categories.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Button type="button" onClick={() => setDialogState({ mode: "add" })}>
          {t("faqs.addFaq")}
        </Button>
      </form>

      <table className="hidden w-full text-left text-sm md:block">
        <thead>
          <tr className="border-b">
            <th className="px-3 py-2">{t("faqs.columns.question")}</th>
            <th className="px-3 py-2">{t("faqs.columns.category")}</th>
            <th className="px-3 py-2">{t("faqs.columns.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((f) => (
            <tr key={f.id} className="border-b">
              <td className="px-3 py-2">{f.question}</td>
              <td className="px-3 py-2">{f.category}</td>
              <td className="px-3 py-2">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setDialogState({ mode: "edit", id: f.id })}
                >
                  {t("faqs.editFaq")}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="space-y-2 md:hidden">
        {rows.map((f) => (
          <li key={f.id}>
            <Card className="space-y-2 p-3">
              <p className="font-medium">{f.question}</p>
              <p className="text-sm text-muted-foreground">{f.category}</p>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setDialogState({ mode: "edit", id: f.id })}
              >
                {t("faqs.editFaq")}
              </Button>
            </Card>
          </li>
        ))}
      </ul>

      <PaginationNav
        label={t("faqs.pager.label")}
        prev={{ href: "#", label: t("faqs.pager.previous") }}
        next={{ href: "#", label: t("faqs.pager.next") }}
        status={t("faqs.showing", { shown: offset + rows.length, total })}
        renderLink={({ side }) =>
          side === "prev" ? (
            <button
              type="button"
              className={btn(!hasPrev)}
              disabled={!hasPrev}
              onClick={() => setPage((p) => p - 1)}
            >
              {t("faqs.pager.previous")}
            </button>
          ) : (
            <button
              type="button"
              className={btn(!hasNext)}
              disabled={!hasNext}
              onClick={() => setPage((p) => p + 1)}
            >
              {t("faqs.pager.next")}
            </button>
          )
        }
      />

      <Dialog open={dialogState !== null} onOpenChange={(next) => !next && setDialogState(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {dialogState?.mode === "add" ? t("faqs.addDialogTitle") : t("faqs.editDialogTitle")}
            </DialogTitle>
          </DialogHeader>
          <FaqForm
            initial={editingRow}
            categories={categories}
            onClose={() => setDialogState(null)}
            onSaved={(row) =>
              setFaqs((prev) =>
                prev.some((f) => f.id === row.id)
                  ? prev.map((f) => (f.id === row.id ? row : f))
                  : [row, ...prev],
              )
            }
          />
        </DialogContent>
      </Dialog>
    </div>
  );
}

function TemplatesSection() {
  const t = useTranslations("adminContent");
  const [previewId, setPreviewId] = useState<string | null>(null);
  const templates = listNotificationTemplates();
  const previewing: NotificationTemplate | undefined = templates.find(
    (tpl) => tpl.id === previewId,
  );

  return (
    <div className="space-y-3">
      <table className="hidden w-full text-left text-sm md:block">
        <thead>
          <tr className="border-b">
            <th className="px-3 py-2">{t("templates.columns.key")}</th>
            <th className="px-3 py-2">{t("templates.columns.channel")}</th>
            <th className="px-3 py-2">{t("templates.columns.actions")}</th>
          </tr>
        </thead>
        <tbody>
          {templates.map((tpl) => (
            <tr key={tpl.id} className="border-b">
              <td className="px-3 py-2">{tpl.key}</td>
              <td className="px-3 py-2">{t(`templates.channel.${tpl.channel}`)}</td>
              <td className="px-3 py-2">
                <Button variant="outline" size="sm" onClick={() => setPreviewId(tpl.id)}>
                  {t("templates.preview")}
                </Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="space-y-2 md:hidden">
        {templates.map((tpl) => (
          <li key={tpl.id}>
            <Card className="space-y-2 p-3">
              <p className="font-medium">{tpl.key}</p>
              <p className="text-sm text-muted-foreground">
                {t(`templates.channel.${tpl.channel}`)}
              </p>
              <Button variant="outline" size="sm" onClick={() => setPreviewId(tpl.id)}>
                {t("templates.preview")}
              </Button>
            </Card>
          </li>
        ))}
      </ul>

      <Sheet open={previewId !== null} onOpenChange={(next) => !next && setPreviewId(null)}>
        <SheetContent side="right">
          <SheetHeader>
            <SheetTitle>{previewing?.key}</SheetTitle>
            <SheetDescription>
              {previewing ? t(`templates.channel.${previewing.channel}`) : null}
            </SheetDescription>
          </SheetHeader>
          {previewing ? (
            <div className="space-y-3 p-4">
              <div>
                <p className="text-sm font-medium">{t("templates.bodyEn")}</p>
                <p className="text-sm text-muted-foreground">{previewing.bodyEn}</p>
              </div>
              <div>
                <p className="text-sm font-medium">{t("templates.bodyHi")}</p>
                <p className="text-sm text-muted-foreground">{previewing.bodyHi}</p>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>
    </div>
  );
}

export function ContentView() {
  const t = useTranslations("adminContent");
  const [section, setSection] = useState<Section>("pages");

  return (
    <div className="space-y-6">
      <div role="tablist" aria-label={t("sectionTabsLabel")} className="flex flex-wrap gap-2">
        {SECTIONS.map((s) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={section === s}
            onClick={() => setSection(s)}
            className={pillClass(section === s)}
          >
            {t(`sectionTabs.${s}`)}
          </button>
        ))}
      </div>
      {section === "pages" ? <PagesSection /> : null}
      {section === "faqs" ? <FaqsSection /> : null}
      {section === "templates" ? <TemplatesSection /> : null}
    </div>
  );
}
