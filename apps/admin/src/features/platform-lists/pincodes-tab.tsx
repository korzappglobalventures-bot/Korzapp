import {
  Alert,
  Button,
  Card,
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
import { addPincodes } from "./api";
import { DeleteDialog } from "./delete-dialog";
import { listErrorKey } from "./errors";
import { usePincodes, useRemovePincode } from "./hooks";
import type { PincodeKind, PincodesAdded } from "./schema";
import { useQueryClient } from "@tanstack/react-query";

const PIN = /^[1-9][0-9]{5}$/;
const CHUNK = 500;

/** Splits pasted text on commas, semicolons, spaces and line breaks. Keeps the order and drops repeats. */
export function splitPincodes(text: string): { valid: string[]; invalid: string[] } {
  const seen = new Set<string>();
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const raw of text.split(/[\s,;]+/)) {
    const v = raw.trim();
    if (!v || seen.has(v)) continue;
    seen.add(v);
    (PIN.test(v) ? valid : invalid).push(v);
  }
  return { valid, invalid };
}

/** A staff-entered pincode list (migration 0256): "served" or "COD". NOTHING reads it yet. */
export function PincodesTab({ kind }: { kind: PincodeKind }) {
  const t = useTranslations("wave3AdminCatalog");
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [note, setNote] = useState("");
  const [prefix, setPrefix] = useState("");
  const [empty, setEmpty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<unknown>(null);
  const [result, setResult] = useState<(PincodesAdded & { clientInvalid: number }) | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const list = usePincodes(kind, prefix.length >= 1 && prefix.length <= 6 ? prefix : "");
  const remove = useRemovePincode();
  const showSkeleton = useDelayed(list.isPending);

  const submit = async () => {
    const { valid, invalid } = splitPincodes(text);
    if (valid.length === 0 && invalid.length === 0) return setEmpty(true);
    setEmpty(false);
    setErr(null);
    setBusy(true);
    try {
      const total: PincodesAdded = { added: 0, already_there: 0, invalid: [], invalid_count: 0 };
      for (let i = 0; i < valid.length; i += CHUNK) {
        const r = await addPincodes({ kind, pincodes: valid.slice(i, i + CHUNK), note });
        total.added += r.added;
        total.already_there += r.already_there;
      }
      setResult({ ...total, clientInvalid: invalid.length });
      setText("");
      void qc.invalidateQueries({ queryKey: ["pl-pincodes"] });
    } catch (e) {
      setErr(e);
    } finally {
      setBusy(false);
    }
  };

  const pages = list.data?.pages ?? [];
  const items = pages.flatMap((p) => p.items);
  const total = pages[0]?.total ?? 0;
  return (
    <div className="space-y-4">
      <Alert variant="info">{t(`pincodes.${kind}.intro`)}</Alert>
      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">{t("pincodes.addTitle")}</h2>
        <form
          noValidate
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <Field
            label={t("pincodes.paste")}
            hint={t("pincodes.pasteHint", { max: CHUNK })}
            error={empty ? t("pincodes.pasteRequired") : undefined}
            required
          >
            {(c) => (
              <Textarea
                {...c}
                className="min-h-28"
                value={text}
                onChange={(e) => setText(e.target.value)}
              />
            )}
          </Field>
          <Field label={t("pincodes.note")} hint={t("pincodes.noteHint")}>
            {(c) => (
              <Input
                {...c}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
            )}
          </Field>
          {err ? (
            <FormMessage tone="error">
              {t(`platformLists.errors.${listErrorKey(err)}` as never)}
            </FormMessage>
          ) : null}
          <Button type="submit" loading={busy}>
            {t("pincodes.add")}
          </Button>
        </form>
        {result ? (
          <Alert variant={result.clientInvalid > 0 ? "info" : "success"}>
            {t("pincodes.result", {
              added: result.added,
              there: result.already_there,
              bad: result.clientInvalid,
            })}
          </Alert>
        ) : null}
      </Card>
      <Field label={t("pincodes.search")} hint={t("pincodes.searchHint")}>
        {(c) => (
          <Input
            {...c}
            inputMode="numeric"
            value={prefix}
            maxLength={6}
            onChange={(e) => setPrefix(e.target.value.replace(/\D/g, ""))}
          />
        )}
      </Field>
      {list.isError ? (
        <DeskLoadError
          title={t("pincodes.errorTitle")}
          onRetry={() => void list.refetch()}
          retrying={list.isFetching}
        />
      ) : list.isPending ? (
        <div aria-busy="true" className="space-y-2">
          {showSkeleton ? <Skeleton className="h-14 w-full" /> : null}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          title={prefix ? t("pincodes.noMatch") : t("pincodes.empty")}
          hint={prefix ? undefined : t("pincodes.emptyHint")}
        />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{t("pincodes.count", { count: total })}</p>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((p) => (
              <li
                key={p.pincode}
                className="flex items-center justify-between gap-2 rounded-md border border-border p-3"
              >
                <div className="min-w-0">
                  <p className="font-medium tabular-nums">{p.pincode}</p>
                  {p.note ? (
                    <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">
                      {p.note}
                    </p>
                  ) : null}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setRemoving(p.pincode)}
                >
                  {t("platformLists.delete")}
                </Button>
              </li>
            ))}
          </ul>
          {list.hasNextPage ? (
            <Button
              type="button"
              variant="outline"
              loading={list.isFetchingNextPage}
              onClick={() => void list.fetchNextPage()}
            >
              {t("pincodes.more")}
            </Button>
          ) : null}
        </>
      )}
      {removing ? (
        <DeleteDialog
          title={t("pincodes.removeTitle", { pincode: removing })}
          pending={remove.isPending}
          error={remove.error}
          onClose={() => setRemoving(null)}
          onDelete={(reason) => remove.mutateAsync({ kind, pincode: removing, reason })}
        />
      ) : null}
    </div>
  );
}
