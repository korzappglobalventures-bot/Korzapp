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
  useDelayed,
} from "@korza/ui";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { DeskLoadError } from "../shell/admin-page";
import { useDeleteLicenceKind, useLicenceKinds, useSaveLicenceKind } from "./hooks";
import type { LicenceKind } from "./schema";

const REASON_MIN = 5;
const CODE = /^[a-z][a-z0-9_]{1,39}$/;

function errorText(t: ReturnType<typeof useTranslations>, e: unknown): string {
  const m = e instanceof Error ? e.message : "";
  const key =
    m === "code_reserved"
      ? "reserved"
      : m === "kind_limit"
        ? "limit"
        : m === "kind_in_use"
          ? "inUse"
          : m === "invalid_input"
            ? "invalid"
            : m === "not_found"
              ? "notFound"
              : m === "forbidden" || m === "not_authenticated"
                ? "forbidden"
                : /fetch|network|load failed|timeout/i.test(m)
                  ? "network"
                  : "unknown";
  return t(`licenceKinds.errors.${key}` as never);
}

function DeleteDialog({ kind, onClose }: { kind: LicenceKind; onClose: () => void }) {
  const t = useTranslations("wave3AdminCatalog");
  const del = useDeleteLicenceKind();
  const [reason, setReason] = useState("");
  const [show, setShow] = useState(false);
  const short = reason.trim().length < REASON_MIN;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("licenceKinds.deleteTitle", { name: kind.name })}</DialogTitle>
          <DialogDescription>{t("licenceKinds.deleteBody")}</DialogDescription>
        </DialogHeader>
        <form
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (short) return setShow(true);
            del.mutate({ code: kind.code, reason }, { onSuccess: onClose });
          }}
        >
          <Field
            label={t("licenceKinds.reason")}
            error={
              show && short ? t("licenceKinds.reasonRequired", { min: REASON_MIN }) : undefined
            }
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
          {del.error ? <FormMessage tone="error">{errorText(t, del.error)}</FormMessage> : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {t("licenceKinds.cancel")}
            </Button>
            <Button type="submit" variant="destructive" loading={del.isPending}>
              {t("licenceKinds.delete")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Licence kinds staff add to the six PRD words (migration 0254); categories can then require them. Nothing blocks a seller. */
export function LicenceKindsTab() {
  const t = useTranslations("wave3AdminCatalog");
  const list = useLicenceKinds();
  const save = useSaveLicenceKind();
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [note, setNote] = useState("");
  const [bad, setBad] = useState<"code" | "name" | null>(null);
  const [deleting, setDeleting] = useState<LicenceKind | null>(null);
  const showSkeleton = useDelayed(list.isPending);

  const submit = () => {
    if (!CODE.test(code.trim().toLowerCase())) return setBad("code");
    if (name.trim().length < 2) return setBad("name");
    setBad(null);
    save.mutate(
      { code: code.trim().toLowerCase(), name, note },
      { onSuccess: () => (setCode(""), setName(""), setNote("")) },
    );
  };
  const edit = (k: LicenceKind) => (setCode(k.code), setName(k.name), setNote(k.note ?? ""));

  return (
    <div className="space-y-4">
      <Alert variant="info">{t("licenceKinds.intro")}</Alert>
      {list.data ? (
        <p className="text-sm text-muted-foreground">
          {t("licenceKinds.fixed", { codes: list.data.fixed.join(", ") })}
        </p>
      ) : null}
      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">{t("licenceKinds.addTitle")}</h2>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field
            label={t("licenceKinds.code")}
            hint={t("licenceKinds.codeHint")}
            error={bad === "code" ? t("licenceKinds.codeInvalid") : undefined}
            required
          >
            {(c) => (
              <Input {...c} value={code} maxLength={40} onChange={(e) => setCode(e.target.value)} />
            )}
          </Field>
          <Field
            label={t("licenceKinds.name")}
            error={bad === "name" ? t("licenceKinds.nameInvalid") : undefined}
            required
          >
            {(c) => (
              <Input {...c} value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
            )}
          </Field>
          <Field label={t("licenceKinds.note")} hint={t("licenceKinds.noteHint")}>
            {(c) => (
              <Input
                {...c}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {save.error ? <FormMessage tone="error">{errorText(t, save.error)}</FormMessage> : null}
          <Button type="submit" loading={save.isPending}>
            {t("licenceKinds.save")}
          </Button>
        </form>
      </Card>
      {list.isError ? (
        <DeskLoadError
          title={t("licenceKinds.errorTitle")}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.isPending ? (
        <div aria-busy="true" className="space-y-2">
          {showSkeleton ? <Skeleton className="h-14 w-full" /> : null}
        </div>
      ) : list.data.kinds.length === 0 ? (
        <EmptyState title={t("licenceKinds.empty")} hint={t("licenceKinds.emptyHint")} />
      ) : (
        <ul className="space-y-2">
          {list.data.kinds.map((k) => (
            <li
              key={k.code}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border p-3"
            >
              <div className="min-w-0">
                <p className="font-medium [overflow-wrap:anywhere]">
                  {k.name} <span className="font-normal text-muted-foreground">({k.code})</span>
                </p>
                <p className="text-sm text-muted-foreground">
                  {k.note ? `${k.note} · ` : ""}
                  {t("licenceKinds.usage", { categories: k.categories, shops: k.shops })}
                </p>
              </div>
              <div className="flex gap-2">
                <Button type="button" variant="outline" onClick={() => edit(k)}>
                  {t("licenceKinds.edit")}
                </Button>
                <Button type="button" variant="outline" onClick={() => setDeleting(k)}>
                  {t("licenceKinds.delete")}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {deleting ? <DeleteDialog kind={deleting} onClose={() => setDeleting(null)} /> : null}
    </div>
  );
}
