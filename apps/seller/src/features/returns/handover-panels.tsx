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
  Field,
  FileInput,
  FormMessage,
  Input,
  Textarea,
  choiceControlClassName,
  formatDateTime,
} from "@korza/ui";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "use-intl";
import { ImageError } from "../products/product-image";
import { useSellerId } from "../products/hooks";
import * as api from "./api";
import { mapReturnsError, type ReturnsErrorKey } from "./errors";
import { useReturnAction } from "./hooks";
import {
  MAX_RETURN_PHOTOS,
  QC_NOTES_MAX,
  QC_NOTES_MIN,
  buildRestock,
  checkQc,
  currentPosition,
  isValidCode,
} from "./handover";
import type { GpsFix, ReturnDetail } from "./schema";

const asLocale = (l: string) => (l === "hi" ? "hi" : "en");

/** A photo the seller chose, and the storage path once it has been uploaded (kept, so a retry does not upload it twice). */
interface Picked {
  key: string;
  file: File;
  path: string | null;
}

/** Up to five photos. Each is shrunk to WebP and uploaded to the private return-evidence bucket when the form is sent. */
function usePhotos(sellerId: string | undefined) {
  const [picked, setPicked] = useState<Picked[]>([]);
  const add = (files: FileList | null) => {
    if (!files) return;
    setPicked((cur) =>
      [
        ...cur,
        ...Array.from(files).map((file) => ({ key: crypto.randomUUID(), file, path: null })),
      ].slice(0, MAX_RETURN_PHOTOS),
    );
  };
  const remove = (key: string) => setPicked((cur) => cur.filter((p) => p.key !== key));
  /** Uploads what is not yet uploaded. Throws ImageError or ReturnsApiError. */
  const upload = async (): Promise<string[]> => {
    if (!sellerId) throw new Error("not_found");
    const next: Picked[] = [];
    for (const p of picked) {
      next.push(
        p.path ? p : { ...p, path: await api.uploadReturnPhoto({ sellerId, file: p.file }) },
      );
      setPicked([...next, ...picked.slice(next.length)]);
    }
    return next.map((p) => p.path as string);
  };
  return { picked, add, remove, upload, clear: () => setPicked([]) };
}

function PhotoField({
  photos,
  label,
  hint,
  error,
}: {
  photos: ReturnType<typeof usePhotos>;
  label: string;
  hint: string;
  error?: string | undefined;
}) {
  const t = useTranslations("sellerReturns");
  return (
    <div className="space-y-2">
      <Field label={label} hint={hint} error={error}>
        {(control) => (
          <FileInput
            {...control}
            size="lg"
            buttonLabel={t("handover.choosePhotos")}
            noFileLabel={t("handover.noPhotos")}
            fileName=""
            accept="image/*"
            capture="environment"
            multiple
            disabled={photos.picked.length >= MAX_RETURN_PHOTOS}
            onChange={(e) => {
              photos.add(e.target.files);
              e.target.value = "";
            }}
          />
        )}
      </Field>
      {photos.picked.length > 0 ? (
        <ul className="space-y-1">
          {photos.picked.map((p) => (
            <li key={p.key} className="flex items-center justify-between gap-2 text-sm">
              <span className="truncate">{p.file.name}</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => photos.remove(p.key)}
                aria-label={t("handover.removePhoto", { name: p.file.name })}
              >
                {t("handover.remove")}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function uploadErrorKey(err: unknown): ReturnsErrorKey {
  if (err instanceof ImageError) return err.message === "type" ? "imageType" : "invalid";
  return mapReturnsError(err);
}

/** Hand-over: the customer's six-digit code, who handed it over, an optional location and photos. A wrong code is an answer that says how many tries are left. */
export function HandoverPanel({ r }: { r: ReturnDetail }) {
  const t = useTranslations("sellerReturns");
  const locale = asLocale(useLocale());
  const sellerId = useSellerId();
  const confirm = useReturnAction(api.confirmReturnPickup, "returns.pickupConfirmed");
  const photos = usePhotos(sellerId.data);
  const [code, setCode] = useState("");
  const [codeBad, setCodeBad] = useState(false);
  const [name, setName] = useState("");
  const [gps, setGps] = useState<GpsFix | null>(null);
  const [locating, setLocating] = useState(false);
  const [gpsFailed, setGpsFailed] = useState(false);
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [answer, setAnswer] = useState<{
    kind: "invalid" | "locked";
    left: number | null;
    until: string | null;
  } | null>(null);
  const [error, setError] = useState<ReturnsErrorKey | null>(null);
  const busy = confirm.isPending || uploading || locating;
  const lockedUntil = answer?.kind === "locked" ? answer.until : (r.code?.locked_until ?? null);
  const left = answer?.left ?? r.code?.attempts_left ?? null;

  const addLocation = async () => {
    setLocating(true);
    setGpsFailed(false);
    const fix = await currentPosition();
    setLocating(false);
    setGps(fix);
    setGpsFailed(fix === null);
  };

  const ask = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const bad = !isValidCode(code.trim());
    setCodeBad(bad);
    if (!bad) setAsking(true);
  };

  const send = async () => {
    setError(null);
    setAnswer(null);
    let paths: string[];
    setUploading(true);
    try {
      paths = await photos.upload();
    } catch (err) {
      setUploading(false);
      setAsking(false);
      setError(uploadErrorKey(err));
      return;
    }
    setUploading(false);
    try {
      const res = await confirm.mutateAsync({
        returnId: r.return_id,
        code: code.trim(),
        gps,
        handedBy: name.trim() || null,
        photos: paths,
      });
      setAsking(false);
      if (!res.ok) {
        setAnswer({
          kind: res.error === "code_locked" ? "locked" : "invalid",
          left: res.attempts_left ?? null,
          until: res.locked_until ?? null,
        });
      } else {
        setCode("");
        photos.clear();
      }
    } catch (err) {
      setAsking(false);
      setError(mapReturnsError(err));
    }
  };

  return (
    <Card className="space-y-4 p-4">
      <h2 className="text-lg font-semibold">{t("handover.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("handover.intro")}</p>
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <form onSubmit={ask} noValidate className="space-y-3">
        <Field
          label={t("handover.codeLabel")}
          hint={t("handover.codeHint")}
          required
          error={codeBad ? t("handover.codeInvalid") : undefined}
        >
          {(control) => (
            <Input
              size="lg"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              {...control}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
            />
          )}
        </Field>
        <Field label={t("handover.nameLabel")} hint={t("handover.nameHint")}>
          {(control) => (
            <Input
              size="lg"
              maxLength={100}
              {...control}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
        </Field>
        <div className="space-y-1">
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => void addLocation()}
          >
            {locating ? t("handover.locating") : t("handover.addLocation")}
          </Button>
          <p className="text-sm text-muted-foreground" aria-live="polite">
            {gps
              ? t("handover.locationAdded")
              : gpsFailed
                ? t("handover.locationSkipped")
                : t("handover.locationHint")}
          </p>
        </div>
        <PhotoField
          photos={photos}
          label={t("handover.photosLabel")}
          hint={t("handover.photosHint", { max: MAX_RETURN_PHOTOS })}
        />
        {answer?.kind === "invalid" ? (
          <Alert variant="error">{t("handover.wrong", { left: answer.left ?? 0 })}</Alert>
        ) : null}
        {lockedUntil ? (
          <Alert variant="error">
            {t("handover.locked", { when: formatDateTime(lockedUntil, locale) })}
          </Alert>
        ) : left !== null && answer === null && left < 5 ? (
          <Alert variant="info">{t("handover.attemptsLeft", { left })}</Alert>
        ) : null}
        <Button type="submit" size="lg" disabled={busy}>
          {uploading
            ? t("handover.uploading")
            : confirm.isPending
              ? t("handover.confirming")
              : t("handover.confirm")}
        </Button>
      </form>
      <AlertDialog open={asking} onOpenChange={(o) => !o && !busy && setAsking(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("handover.dialogTitle", { code: r.short_code })}</AlertDialogTitle>
            <AlertDialogDescription>{t("handover.dialogBody")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              {busy ? t("confirm.working") : t("handover.dialogYes")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** Check the item: pass or fail, notes, what goes back on the shelf, and photos (required for a fail). */
export function QcPanel({ r }: { r: ReturnDetail }) {
  const t = useTranslations("sellerReturns");
  const sellerId = useSellerId();
  const record = useReturnAction(api.recordReturnQc, "returns.checkRecorded");
  const photos = usePhotos(sellerId.data);
  const [outcome, setOutcome] = useState<"pass" | "fail">("pass");
  const [notes, setNotes] = useState("");
  const [back, setBack] = useState<Record<string, number>>(() =>
    Object.fromEntries(r.lines.map((l) => [l.order_item_id, l.qty])),
  );
  const [problem, setProblem] = useState<"notes" | "photo" | null>(null);
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<ReturnsErrorKey | null>(null);
  const busy = record.isPending || uploading;

  const ask = (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const c = checkQc({ outcome, notes, photoCount: photos.picked.length });
    setProblem(c === "ok" ? null : c);
    if (c === "ok") setAsking(true);
  };

  const send = async () => {
    setError(null);
    let paths: string[];
    setUploading(true);
    try {
      paths = await photos.upload();
    } catch (err) {
      setUploading(false);
      setAsking(false);
      setError(uploadErrorKey(err));
      return;
    }
    setUploading(false);
    try {
      await record.mutateAsync({
        returnId: r.return_id,
        outcome,
        notes: notes.trim() || null,
        restock: outcome === "pass" ? buildRestock(r.lines, back) : [],
        photos: paths,
      });
      setAsking(false);
    } catch (err) {
      setAsking(false);
      setError(mapReturnsError(err));
    }
  };

  return (
    <Card className="space-y-4 p-4">
      <h2 className="text-lg font-semibold">{t("qc.title")}</h2>
      <p className="text-sm text-muted-foreground">{t("qc.intro")}</p>
      {error ? <Alert variant="error">{t(`errors.${error}` as never)}</Alert> : null}
      <form onSubmit={ask} noValidate className="space-y-3">
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t("qc.outcomeLabel")}</legend>
          {(["pass", "fail"] as const).map((o) => (
            <label key={o} className="flex min-h-12 cursor-pointer items-center gap-2 text-sm">
              <input
                type="radio"
                name="qc-outcome"
                className={choiceControlClassName}
                checked={outcome === o}
                onChange={() => {
                  setOutcome(o);
                  setProblem(null);
                }}
              />
              {t(`qc.outcome.${o}` as never)}
            </label>
          ))}
        </fieldset>
        <Field
          label={outcome === "fail" ? t("qc.notesLabelFail") : t("qc.notesLabelPass")}
          hint={t("qc.notesHint", { min: QC_NOTES_MIN, max: QC_NOTES_MAX })}
          required={outcome === "fail"}
          error={
            problem === "notes"
              ? t("qc.notesInvalid", { min: QC_NOTES_MIN, max: QC_NOTES_MAX })
              : undefined
          }
        >
          {(control) => (
            <Textarea
              rows={4}
              maxLength={QC_NOTES_MAX}
              {...control}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          )}
        </Field>
        {outcome === "pass" ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("qc.restockTitle")}</legend>
            <p className="text-sm text-muted-foreground">{t("qc.restockHint")}</p>
            {r.lines.map((l) => (
              <Field
                key={l.order_item_id}
                label={t("qc.restockLine", { title: l.title, qty: l.qty })}
              >
                {(control) => (
                  // A count, not money: a numeric keypad on a text input (never type="number", DESIGN 3.6).
                  <Input
                    size="lg"
                    className="w-24"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    {...control}
                    value={String(back[l.order_item_id] ?? 0)}
                    onChange={(e) =>
                      setBack((cur) => ({
                        ...cur,
                        [l.order_item_id]: Math.min(
                          l.qty,
                          Math.max(0, Math.trunc(Number(e.target.value.replace(/\D/g, "")) || 0)),
                        ),
                      }))
                    }
                  />
                )}
              </Field>
            ))}
          </fieldset>
        ) : null}
        <PhotoField
          photos={photos}
          label={outcome === "fail" ? t("qc.photosLabelFail") : t("qc.photosLabelPass")}
          hint={t("handover.photosHint", { max: MAX_RETURN_PHOTOS })}
          error={problem === "photo" ? t("qc.photoRequired") : undefined}
        />
        <Button type="submit" size="lg" disabled={busy}>
          {uploading ? t("handover.uploading") : record.isPending ? t("qc.saving") : t("qc.save")}
        </Button>
      </form>
      <AlertDialog open={asking} onOpenChange={(o) => !o && !busy && setAsking(false)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("qc.dialogTitle", { code: r.short_code })}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(`qc.dialogBody.${outcome}` as never)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>{t("confirm.cancel")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={busy}
              onClick={(e) => {
                e.preventDefault();
                void send();
              }}
            >
              {busy ? t("confirm.working") : t("qc.dialogYes")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** The recorded check and the refund state in words. Never an amount. */
export function QcAndRefundSummary({ r }: { r: ReturnDetail }) {
  const t = useTranslations("sellerReturns");
  const locale = asLocale(useLocale());
  const state = r.refund?.state ?? "none";
  const showRefund = r.status !== "return_requested" && r.status !== "pickup_rejected";
  return (
    <>
      {r.qc ? (
        <Card className="space-y-1 p-4">
          <h2 className="text-lg font-semibold">{t("qc.resultTitle")}</h2>
          <p className="text-sm font-medium">
            {t(`qc.result.${r.qc.outcome === "pass" ? "pass" : "fail"}` as never)}
            {r.qc.at ? ` · ${formatDateTime(r.qc.at, locale)}` : ""}
          </p>
          {r.qc.notes ? <p className="whitespace-pre-wrap text-sm">{r.qc.notes}</p> : null}
          {r.qc.outcome === "pass" ? (
            <p className="text-sm text-muted-foreground">
              {t("qc.restocked", { count: r.qc.restocked ?? 0 })}
            </p>
          ) : null}
        </Card>
      ) : null}
      {showRefund ? (
        <Card className="space-y-1 p-4">
          <h2 className="text-lg font-semibold">{t("refund.title")}</h2>
          <p className="text-sm">
            {t.has(`refund.state.${state}` as never)
              ? t(`refund.state.${state}` as never)
              : t("refund.state.unknown")}
          </p>
        </Card>
      ) : null}
    </>
  );
}
