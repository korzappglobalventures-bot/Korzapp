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
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { contentErrorKey } from "./errors";
import { useDeleteFaq, useFaqs, useReorderFaqs, useSaveFaq, useSetFaqStatus } from "./hooks";
import type { Faq } from "./schema";

function FaqForm({ faq, onClose }: { faq: Faq | null; onClose: () => void }) {
  const t = useTranslations("adminContent");
  const save = useSaveFaq();
  const [f, setF] = useState({
    question_en: faq?.question_en ?? "",
    answer_en: faq?.answer_en ?? "",
    question_hi: faq?.question_hi ?? "",
    answer_hi: faq?.answer_hi ?? "",
  });
  const [bad, setBad] = useState<"en" | "hi" | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });

  const submit = async () => {
    if (f.question_en.trim() === "" || f.answer_en.trim() === "") return setBad("en");
    if ((f.question_hi.trim() === "") !== (f.answer_hi.trim() === "")) return setBad("hi");
    setBad(null);
    try {
      await save.mutateAsync({ id: faq?.id ?? null, version: faq?.version ?? null, patch: f });
      onClose();
    } catch {
      /* shown below */
    }
  };

  return (
    <Card className="space-y-3 p-4">
      <h2 className="text-base font-semibold">{faq ? t("faq.edit") : t("faq.add")}</h2>
      {bad ? (
        <Alert variant="error">{t(bad === "en" ? "faq.needEnglish" : "faq.needBothHindi")}</Alert>
      ) : null}
      {save.isError ? (
        <Alert variant="error">{t(`errors.${contentErrorKey(save.error)}` as never)}</Alert>
      ) : null}
      <Field label={t("faq.questionEn")} required>
        {(c) => (
          <Input {...c} maxLength={300} value={f.question_en} onChange={set("question_en")} />
        )}
      </Field>
      <Field label={t("faq.answerEn")} required>
        {(c) => (
          <Textarea
            {...c}
            rows={4}
            maxLength={4000}
            value={f.answer_en}
            onChange={set("answer_en")}
          />
        )}
      </Field>
      <Field label={t("faq.questionHi")} hint={t("faq.hindiHint")}>
        {(c) => (
          <Input {...c} maxLength={300} value={f.question_hi} onChange={set("question_hi")} />
        )}
      </Field>
      <Field label={t("faq.answerHi")}>
        {(c) => (
          <Textarea
            {...c}
            rows={4}
            maxLength={4000}
            value={f.answer_hi}
            onChange={set("answer_hi")}
          />
        )}
      </Field>
      <div className="flex gap-2">
        <Button disabled={save.isPending} onClick={() => void submit()}>
          {save.isPending ? t("working") : t("faq.save")}
        </Button>
        <Button variant="outline" onClick={onClose}>
          {t("cancel")}
        </Button>
      </div>
    </Card>
  );
}

/** FAQs in English and (optionally) Hindi, in the order shoppers see them (migration 0207). One person may edit and publish. */
export function FaqsTab() {
  const t = useTranslations("adminContent");
  const q = useFaqs();
  const showSkeleton = useDelayed(q.isPending);
  const status = useSetFaqStatus();
  const del = useDeleteFaq();
  const reorder = useReorderFaqs();
  const [editing, setEditing] = useState<Faq | "new" | null>(null);
  const [deleting, setDeleting] = useState<Faq | null>(null);
  const err = status.error ?? del.error ?? reorder.error;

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
  const faqs = q.data;
  const move = (i: number, d: -1 | 1) => {
    const ids = faqs.map((x) => x.id);
    const j = i + d;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j]!, ids[i]!];
    reorder.mutate(ids);
  };

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t("faqIntro")}</p>
      {err ? <Alert variant="error">{t(`errors.${contentErrorKey(err)}` as never)}</Alert> : null}
      {editing ? (
        <FaqForm
          key={editing === "new" ? "new" : editing.id}
          faq={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
        />
      ) : (
        <Button onClick={() => setEditing("new")}>{t("faq.add")}</Button>
      )}
      {faqs.length === 0 ? (
        <EmptyState title={t("faq.empty")} hint={t("faq.emptyHint")} />
      ) : (
        <ul className="space-y-2">
          {faqs.map((f, i) => (
            <li key={f.id}>
              <Card className="space-y-2 p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1">
                    <p className="font-medium">{f.question_en}</p>
                    <p className="whitespace-pre-line text-sm text-muted-foreground">
                      {f.answer_en}
                    </p>
                    {f.question_hi ? (
                      <p className="text-sm">{f.question_hi}</p>
                    ) : (
                      <p className="text-sm text-muted-foreground">{t("faq.noHindi")}</p>
                    )}
                  </div>
                  <span className="rounded-full border border-border px-2 py-0.5 text-xs">
                    {t(`faq.status.${f.status}` as never)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={t("faq.up")}
                    disabled={i === 0 || reorder.isPending}
                    onClick={() => move(i, -1)}
                  >
                    ↑
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={t("faq.down")}
                    disabled={i === faqs.length - 1 || reorder.isPending}
                    onClick={() => move(i, 1)}
                  >
                    ↓
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setEditing(f)}>
                    {t("faq.edit")}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={status.isPending}
                    onClick={() =>
                      status.mutate({
                        id: f.id,
                        status: f.status === "published" ? "draft" : "published",
                        version: f.version,
                      })
                    }
                  >
                    {f.status === "published" ? t("faq.unpublish") : t("faq.publish")}
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => setDeleting(f)}>
                    {t("faq.delete")}
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(o) => (o || del.isPending ? undefined : setDeleting(null))}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("faq.deleteTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{deleting?.question_en}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={del.isPending}>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={del.isPending}
              onClick={(e) => {
                e.preventDefault();
                if (deleting) del.mutate(deleting.id, { onSettled: () => setDeleting(null) });
              }}
            >
              {del.isPending ? t("working") : t("confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
