import {
  Alert,
  Button,
  Card,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  EmptyState,
  Field,
  FormMessage,
  Input,
  Skeleton,
  Textarea,
  formatDateTime,
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useLocale, useTranslations } from "use-intl";
import { DeskLoadError } from "../shell/admin-page";
import { useAddBannedKeyword, useBannedKeywords, useRemoveBannedKeyword } from "./hooks";
import type { BannedKeyword } from "./schema";

const REASON_MIN = 5;

function errorText(t: ReturnType<typeof useTranslations>, e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  const key =
    m === "keyword_exists"
      ? "exists"
      : m === "keyword_limit"
        ? "limit"
        : m === "invalid_input"
          ? "invalid"
          : m === "forbidden" || m === "not_authenticated"
            ? "forbidden"
            : /fetch|network|load failed|timeout/i.test(m)
              ? "network"
              : "unknown";
  return t(`bannedWords.errors.${key}` as never);
}

function RemoveDialog({ item, onClose }: { item: BannedKeyword; onClose: () => void }) {
  const t = useTranslations("wave3AdminCatalog");
  const remove = useRemoveBannedKeyword();
  const [reason, setReason] = useState("");
  const [show, setShow] = useState(false);
  const short = reason.trim().length < REASON_MIN;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("bannedWords.removeTitle", { word: item.word })}</DialogTitle>
          <DialogDescription>{t("bannedWords.removeBody")}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (short) return setShow(true);
            remove.mutate({ id: item.id, reason }, { onSuccess: onClose });
          }}
        >
          <Field
            label={t("bannedWords.reason")}
            hint={t("bannedWords.reasonHint", { min: REASON_MIN })}
            error={show && short ? t("bannedWords.reasonRequired", { min: REASON_MIN }) : undefined}
            required
          >
            {(c) => (
              <Textarea
                {...c}
                value={reason}
                maxLength={500}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
          </Field>
          {remove.error ? (
            <FormMessage tone="error">{errorText(t, remove.error)}</FormMessage>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("bannedWords.cancel")}
            </Button>
            <Button type="submit" variant="destructive" loading={remove.isPending}>
              {t("bannedWords.remove")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The staff-kept list of banned words. A match only flags a product for the moderator; nothing is rejected or blocked. */
export function BannedWordsTab() {
  const t = useTranslations("wave3AdminCatalog");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const list = useBannedKeywords();
  const add = useAddBannedKeyword();
  const [word, setWord] = useState("");
  const [note, setNote] = useState("");
  const [removing, setRemoving] = useState<BannedKeyword | null>(null);
  const [missing, setMissing] = useState(false);
  const showSkeleton = useDelayed(list.isPending);

  const submit = () => {
    if (word.trim().length < 2) return setMissing(true);
    setMissing(false);
    add.mutate({ word, note }, { onSuccess: () => (setWord(""), setNote("")) });
  };

  return (
    <div className="space-y-4">
      <Alert variant="info">{t("bannedWords.intro")}</Alert>
      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">{t("bannedWords.addTitle")}</h2>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={t("bannedWords.word")}
            hint={t("bannedWords.wordHint")}
            error={missing ? t("bannedWords.wordRequired") : undefined}
            required
          >
            {(c) => (
              <Input {...c} value={word} maxLength={60} onChange={(e) => setWord(e.target.value)} />
            )}
          </Field>
          <Field label={t("bannedWords.note")} hint={t("bannedWords.noteHint")}>
            {(c) => (
              <Input
                {...c}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {add.error ? <FormMessage tone="error">{errorText(t, add.error)}</FormMessage> : null}
          <Button type="submit" loading={add.isPending}>
            {t("bannedWords.add")}
          </Button>
        </form>
      </Card>
      {list.isError ? (
        <DeskLoadError
          title={t("bannedWords.errorTitle")}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.isPending ? (
        <div aria-busy="true" className="space-y-2">
          {showSkeleton ? <Skeleton className="h-14 w-full" /> : null}
        </div>
      ) : list.data.length === 0 ? (
        <EmptyState title={t("bannedWords.empty")} hint={t("bannedWords.emptyHint")} />
      ) : (
        <ul className="space-y-2">
          {list.data.map((k) => (
            <li
              key={k.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
            >
              <div className="min-w-0">
                <p className="font-medium [overflow-wrap:anywhere]">{k.word}</p>
                <p className="text-sm text-muted-foreground">
                  {k.note ? `${k.note} · ` : ""}
                  {t("bannedWords.added", { at: formatDateTime(k.created_at, locale) })}
                </p>
              </div>
              <Button type="button" variant="outline" onClick={() => setRemoving(k)}>
                {t("bannedWords.remove")}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {removing ? <RemoveDialog item={removing} onClose={() => setRemoving(null)} /> : null}
    </div>
  );
}
