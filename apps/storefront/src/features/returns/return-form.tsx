"use client";

import { Button, Card, Field, cn, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { ActionMessage } from "../cart/action-message";
import { localePath } from "../catalog/paths";
import { requestReturn } from "./actions";
import {
  MAX_NOTE,
  MAX_PHOTOS,
  buildInput,
  checkRequest,
  errorKey,
  newRequestKey,
  photosNeeded,
  reasonText,
  reasonsFor,
  type ChosenLine,
} from "./core";
import { PhotoError, uploadReturnPhoto } from "./photo";
import type { EligibleLine, PhotosRule, ReturnChoice, ReturnReason } from "./types";

type Pick = { on: boolean; qty: number; reason: string };

/**
 * The request form for ONE delivered shipment (one request covers one parcel). Photos are shrunk and uploaded to the private bucket
 * when the customer sends, once per file; the request key is made once per form and reused on every retry, so a repeat after a bad
 * network can never create a second request. Every error code has its own sentence (en, hi).
 */
export function ReturnForm({
  locale,
  shipmentId,
  lines,
  reasons,
  rule,
}: {
  locale: string;
  shipmentId: string;
  /** Only the lines that can still be returned for some reason. */
  lines: EligibleLine[];
  reasons: ReturnReason[];
  rule: PhotosRule;
}) {
  const t = useTranslations("returns");
  const router = useRouter();
  const uid = useId();
  const [open, setOpen] = useState(false);
  const [picks, setPicks] = useState<Record<string, Pick>>(() =>
    Object.fromEntries(lines.map((l) => [l.orderItemId, { on: false, qty: 1, reason: "" }])),
  );
  const [note, setNote] = useState("");
  const [choice, setChoice] = useState<ReturnChoice | "">("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState<"idle" | "uploading" | "sending">("idle");
  const [error, setError] = useState<{ code: string; seq: number } | null>(null);
  // One key per form session. Photos already uploaded stay uploaded on a retry (File -> object name).
  const [key] = useState(newRequestKey);
  const uploaded = useRef(new Map<File, string>());
  const fileInput = useRef<HTMLInputElement>(null);

  if (!open) {
    return (
      <div>
        <Button variant="outline" aria-expanded={false} onClick={() => setOpen(true)}>
          {t("form.open")}
        </Button>
      </div>
    );
  }

  const chosen: ChosenLine[] = lines
    .filter((l) => picks[l.orderItemId]?.on)
    .map((l) => ({
      orderItemId: l.orderItemId,
      qty: picks[l.orderItemId]!.qty,
      reasonCode: picks[l.orderItemId]!.reason,
    }));
  const needPhotos = photosNeeded(rule, chosen, reasons);
  const setPick = (id: string, patch: Partial<Pick>) =>
    setPicks((p) => ({ ...p, [id]: { ...p[id]!, ...patch } }));
  const fail = (code: string) => setError({ code, seq: Date.now() });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy !== "idle") return;
    setError(null);
    const check = checkRequest({
      lines,
      chosen,
      reasons,
      rule,
      note,
      photoCount: files.length,
      choice,
    });
    if (!check.ok || choice === "") return fail(check.ok ? "no_choice" : check.code);
    try {
      setBusy("uploading");
      const names: string[] = [];
      for (const f of files) {
        let name = uploaded.current.get(f);
        if (!name) {
          name = await uploadReturnPhoto(f);
          uploaded.current.set(f, name);
        }
        names.push(name);
      }
      setBusy("sending");
      const res = await requestReturn(
        buildInput({ shipmentId, chosen, choice, note, photos: names, key }),
      );
      if (res.status === "ok") {
        router.push(
          `${localePath(locale as "en" | "hi", `/account/returns/${res.returnId}`)}?requested=1`,
        );
        return;
      }
      fail(res.code);
    } catch (err) {
      fail(err instanceof PhotoError ? err.code : "network");
    }
    setBusy("idle");
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files, ...Array.from(list)].slice(0, MAX_PHOTOS);
    setFiles(next);
    if (fileInput.current) fileInput.current.value = "";
  }

  const kindLabel = (k: "fault" | "change_of_mind") => t(`form.kind.${k}`);

  return (
    <Card className="p-4">
      <form
        onSubmit={submit}
        className="flex flex-col gap-5"
        aria-labelledby={`${uid}-heading`}
        noValidate
      >
        <h3 id={`${uid}-heading`} className="text-base font-semibold">
          {t("form.heading")}
        </h3>

        <fieldset className="flex flex-col gap-3">
          <legend className="font-medium">{t("form.itemsLegend")}</legend>
          <ul className="flex flex-col gap-3">
            {lines.map((l) => {
              const p = picks[l.orderItemId]!;
              const options = reasonsFor(l, reasons);
              return (
                <li
                  key={l.orderItemId}
                  className="flex flex-col gap-2 rounded-lg border border-border p-3"
                >
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      className="size-5"
                      checked={p.on}
                      onChange={(e) => setPick(l.orderItemId, { on: e.target.checked })}
                    />
                    <span className="font-medium">{l.title}</span>
                  </label>
                  {p.on ? (
                    <div className="grid gap-3 sm:grid-cols-2">
                      <Field label={t("form.qty", { max: l.qtyAvailable })}>
                        {(c) => (
                          <select
                            {...c}
                            className={inputClassName}
                            value={p.qty}
                            onChange={(e) =>
                              setPick(l.orderItemId, { qty: Number(e.target.value) })
                            }
                          >
                            {Array.from({ length: l.qtyAvailable }, (_, i) => i + 1).map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        )}
                      </Field>
                      <Field label={t("form.reason")} required>
                        {(c) => (
                          <select
                            {...c}
                            className={inputClassName}
                            value={p.reason}
                            onChange={(e) => setPick(l.orderItemId, { reason: e.target.value })}
                          >
                            <option value="">{t("form.reasonPlaceholder")}</option>
                            {(["fault", "change_of_mind"] as const).map((k) => {
                              const group = options.filter((r) => r.kind === k);
                              return group.length === 0 ? null : (
                                <optgroup key={k} label={kindLabel(k)}>
                                  {group.map((r) => (
                                    <option key={r.code} value={r.code}>
                                      {reasonText(r, locale)}
                                    </option>
                                  ))}
                                </optgroup>
                              );
                            })}
                          </select>
                        )}
                      </Field>
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </fieldset>

        <Field label={t("form.note")} hint={t("form.noteHint", { max: MAX_NOTE })}>
          {(c) => (
            <textarea
              {...c}
              rows={3}
              maxLength={MAX_NOTE}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className={cn(inputClassName, "h-auto min-h-24 py-2")}
            />
          )}
        </Field>

        <div className="flex flex-col gap-2">
          <p className="font-medium" id={`${uid}-photos`}>
            {needPhotos ? t("form.photosRequired") : t("form.photos")}
          </p>
          <p className="text-sm text-muted-foreground">
            {t("form.photosHint", { max: MAX_PHOTOS })}
          </p>
          <input
            ref={fileInput}
            type="file"
            accept="image/*"
            multiple
            aria-labelledby={`${uid}-photos`}
            disabled={files.length >= MAX_PHOTOS || busy !== "idle"}
            onChange={(e) => addFiles(e.target.files)}
            className="min-h-11 text-sm"
          />
          {files.length > 0 ? (
            <ul className="flex flex-col gap-1 text-sm">
              {files.map((f, n) => (
                <li
                  key={`${f.name}-${n}`}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <span className="break-all">{f.name}</span>
                  <Button
                    variant="outline"
                    disabled={busy !== "idle"}
                    onClick={() => setFiles((all) => all.filter((_, i) => i !== n))}
                  >
                    {t("form.photoRemove")}
                    <span className="sr-only"> {f.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="font-medium">{t("form.choiceLegend")}</legend>
          {(["pickup", "dropoff"] as const).map((c) => (
            <label key={c} className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name={`${uid}-choice`}
                className="size-5"
                checked={choice === c}
                onChange={() => setChoice(c)}
              />
              <span>{t(`form.choice.${c}`)}</span>
            </label>
          ))}
        </fieldset>

        {error ? (
          <ActionMessage key={error.seq} variant="error">
            {t(errorKey("form", error.code))}
          </ActionMessage>
        ) : null}
        <p className="sr-only" role="status">
          {busy === "uploading" ? t("form.uploading") : busy === "sending" ? t("form.sending") : ""}
        </p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={busy !== "idle"}>
            {busy === "uploading"
              ? t("form.uploading")
              : busy === "sending"
                ? t("form.sending")
                : t("form.submit")}
          </Button>
          <Button variant="outline" disabled={busy !== "idle"} onClick={() => setOpen(false)}>
            {t("form.close")}
          </Button>
        </div>
      </form>
    </Card>
  );
}
