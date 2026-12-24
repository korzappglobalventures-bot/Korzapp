import {
  Alert,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Select,
  Textarea,
  focusFirstInvalid,
} from "@korza/ui";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { mapBrandError } from "./api";
import { useBrandSearch, useDeleteBrand, useMergeBrand, useRenameBrand } from "./hooks";
import type { Brand } from "./schema";

const REASON_MIN = 5;
const REASON_MAX = 500;

/** A dialog with a required reason, a body and a pending save (rename, merge and delete share it). */
function ActionDialog({
  title,
  description,
  confirm,
  tone,
  disabled,
  pending,
  error,
  onClose,
  onSubmit,
  reason,
  setReason,
  children,
}: {
  title: string;
  description: string;
  confirm: string;
  tone?: "destructive";
  disabled?: boolean;
  pending: boolean;
  error: unknown;
  onClose: () => void;
  onSubmit: () => void;
  reason: string;
  setReason: (v: string) => void;
  children?: ReactNode;
}) {
  const t = useTranslations("wave3AdminCatalog");
  const a = useTranslations("adminBrands");
  const [showError, setShowError] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const tooShort = reason.trim().length < REASON_MIN;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form
          ref={formRef}
          noValidate
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (tooShort) {
              setShowError(true);
              requestAnimationFrame(() => focusFirstInvalid(formRef.current));
              return;
            }
            onSubmit();
          }}
        >
          {children}
          <Field
            label={a("review.reason")}
            hint={a("review.reasonHint", { min: REASON_MIN })}
            error={
              showError && tooShort ? a("review.reasonRequired", { min: REASON_MIN }) : undefined
            }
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
          {error ? (
            <Alert variant="error">
              {mapBrandError(error) === "nameTaken" ||
              mapBrandError(error) === "inUse" ||
              mapBrandError(error) === "notShared"
                ? t(`brandActions.errors.${mapBrandError(error)}` as never)
                : a(`errors.${mapBrandError(error)}` as never)}
            </Alert>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose}>
              {a("review.cancel")}
            </Button>
            <Button
              type="submit"
              variant={tone === "destructive" ? "destructive" : "default"}
              loading={pending}
              disabled={disabled}
            >
              {confirm}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({ brand, onClose }: { brand: Brand; onClose: () => void }) {
  const t = useTranslations("wave3AdminCatalog");
  const rename = useRenameBrand();
  const [name, setName] = useState(brand.name);
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      title={t("brandActions.rename.title", { name: brand.name })}
      description={t("brandActions.rename.description")}
      confirm={t("brandActions.rename.confirm")}
      pending={rename.isPending}
      error={rename.error}
      onClose={onClose}
      reason={reason}
      setReason={setReason}
      disabled={name.trim().length < 2 || name.trim() === brand.name}
      onSubmit={() => rename.mutate({ id: brand.id, name, reason }, { onSuccess: onClose })}
    >
      <Field label={t("brandActions.rename.nameLabel")} required>
        {(c) => (
          <Input {...c} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
        )}
      </Field>
    </ActionDialog>
  );
}

function MergeDialog({
  brand,
  onClose,
  onGone,
}: {
  brand: Brand;
  onClose: () => void;
  onGone: () => void;
}) {
  const t = useTranslations("wave3AdminCatalog");
  const merge = useMergeBrand();
  const [q, setQ] = useState("");
  const [into, setInto] = useState("");
  const [reason, setReason] = useState("");
  const found = useBrandSearch(q);
  const options = (found.data ?? []).filter((b) => b.id !== brand.id);
  return (
    <ActionDialog
      title={t("brandActions.merge.title", { name: brand.name })}
      description={t("brandActions.merge.description", { products: brand.products })}
      confirm={t("brandActions.merge.confirm")}
      tone="destructive"
      pending={merge.isPending}
      error={merge.error}
      onClose={onClose}
      reason={reason}
      setReason={setReason}
      disabled={into === ""}
      onSubmit={() => merge.mutate({ from: brand.id, into, reason }, { onSuccess: onGone })}
    >
      <Field label={t("brandActions.merge.searchLabel")} hint={t("brandActions.merge.searchHint")}>
        {(c) => (
          <Input
            {...c}
            type="search"
            value={q}
            maxLength={60}
            onChange={(e) => {
              setQ(e.target.value);
              setInto("");
            }}
          />
        )}
      </Field>
      {q.trim().length >= 2 ? (
        found.isLoading ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("brandActions.merge.searching")}
          </p>
        ) : options.length === 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            {t("brandActions.merge.none")}
          </p>
        ) : (
          <Field label={t("brandActions.merge.targetLabel")} required>
            {(c) => (
              <Select {...c} value={into} onChange={(e) => setInto(e.target.value)}>
                <option value="">{t("brandActions.merge.choose")}</option>
                {options.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        )
      ) : null}
    </ActionDialog>
  );
}

function DeleteDialog({
  brand,
  onClose,
  onGone,
}: {
  brand: Brand;
  onClose: () => void;
  onGone: () => void;
}) {
  const t = useTranslations("wave3AdminCatalog");
  const del = useDeleteBrand();
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      title={t("brandActions.delete.title", { name: brand.name })}
      description={t("brandActions.delete.description")}
      confirm={t("brandActions.delete.confirm")}
      tone="destructive"
      pending={del.isPending}
      error={del.error}
      onClose={onClose}
      reason={reason}
      setReason={setReason}
      onSubmit={() => del.mutate({ id: brand.id, reason }, { onSuccess: onGone })}
    />
  );
}

/** Rename, merge and delete for one brand. `onGone` runs after a merge or delete, when the brand no longer exists. */
export function BrandActions({ brand, onGone }: { brand: Brand; onGone: () => void }) {
  const t = useTranslations("wave3AdminCatalog");
  const [open, setOpen] = useState<"rename" | "merge" | "delete" | null>(null);
  const close = () => setOpen(null);
  return (
    <div className="space-y-2 border-t border-border pt-3">
      <h3 className="text-sm font-semibold">{t("brandActions.heading")}</h3>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={() => setOpen("rename")}>
          {t("brandActions.rename.open")}
        </Button>
        <Button type="button" variant="outline" onClick={() => setOpen("merge")}>
          {t("brandActions.merge.open")}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={brand.products > 0}
          aria-describedby={brand.products > 0 ? `brand-delete-hint-${brand.id}` : undefined}
          onClick={() => setOpen("delete")}
        >
          {t("brandActions.delete.open")}
        </Button>
      </div>
      {brand.products > 0 ? (
        <p id={`brand-delete-hint-${brand.id}`} className="text-sm text-muted-foreground">
          {t("brandActions.delete.inUse", { products: brand.products })}
        </p>
      ) : null}
      {open === "rename" ? <RenameDialog brand={brand} onClose={close} /> : null}
      {open === "merge" ? (
        <MergeDialog
          brand={brand}
          onClose={close}
          onGone={() => {
            close();
            onGone();
          }}
        />
      ) : null}
      {open === "delete" ? (
        <DeleteDialog
          brand={brand}
          onClose={close}
          onGone={() => {
            close();
            onGone();
          }}
        />
      ) : null}
    </div>
  );
}
