"use client";

import { Button, Card, Field, cn, inputClassName } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage } from "../cart/action-message";
import { saveRefundDestination } from "./destination-actions";
import {
  checkDestination,
  destinationErrorKey,
  maskedTail,
  type DestinationKind,
  type RefundDestination,
} from "./destination";

type Applies = Extract<RefundDestination, { applies: true }>;

/**
 * "Where should we send your refund?" for a cash-on-delivery return. The value is typed twice. It is held in this component only until the
 * Server Action has it: it is cleared as soon as the save succeeds, never written to the URL, local storage or a log. A saved destination is shown
 * only as its last four characters.
 */
export function DestinationForm({ returnId, d }: { returnId: string; d: Applies }) {
  const t = useTranslations("returns");
  const router = useRouter();
  const saved = d.state === "saved" && d.kind !== null && d.last4 !== null;
  const [editing, setEditing] = useState(!saved);
  const [kind, setKind] = useState<DestinationKind>(d.kind ?? "upi");
  const [value, setValue] = useState("");
  const [again, setAgain] = useState("");
  const [ifsc, setIfsc] = useState("");
  const [name, setName] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ code: string; seq: number } | null>(null);

  if (!editing && saved && d.kind && d.last4) {
    return (
      <Card className="flex flex-col gap-3 p-4" data-testid="destination-saved">
        <p className="font-medium">
          {d.kind === "upi"
            ? t("destination.savedUpi", { tail: maskedTail(d.last4) })
            : t("destination.savedBank", { tail: maskedTail(d.last4) })}
        </p>
        {d.kind === "bank" && d.holderName ? (
          <p className="text-sm text-muted-foreground">
            {t("destination.savedHolder", { name: d.holderName })}
            {d.ifsc ? ` · ${d.ifsc}` : ""}
          </p>
        ) : null}
        <p className="text-sm text-muted-foreground">{t("destination.savedNote")}</p>
        {d.canSet ? (
          <div>
            <Button variant="outline" onClick={() => setEditing(true)}>
              {t("destination.change")}
            </Button>
            <p className="mt-2 text-sm text-muted-foreground">
              {t("destination.changesLeft", { count: d.changesLeft })}
            </p>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t("destination.locked")}</p>
        )}
      </Card>
    );
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pending) return;
    const checked = checkDestination({ kind, value, valueAgain: again, ifsc, holderName: name });
    if (!checked.ok) {
      setError({ code: checked.code, seq: Date.now() });
      return;
    }
    setPending(true);
    setError(null);
    let code = "network";
    try {
      const res = await saveRefundDestination({
        returnId,
        kind,
        value,
        valueAgain: again,
        ifsc,
        holderName: name,
      });
      if (res.status === "ok") {
        setValue("");
        setAgain("");
        setIfsc("");
        setName("");
        router.refresh();
        setEditing(false);
        setPending(false);
        return;
      }
      code = res.code;
    } catch {
      /* stays "network" */
    }
    setError({ code, seq: Date.now() });
    setPending(false);
  }

  return (
    <Card className="p-4">
      <form
        onSubmit={submit}
        className="flex flex-col gap-4"
        noValidate
        data-testid="destination-form"
      >
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 font-medium">{t("destination.kindLabel")}</legend>
          {(["upi", "bank"] as const).map((k) => (
            <label key={k} className="flex min-h-11 items-center gap-3">
              <input
                type="radio"
                name="destination-kind"
                value={k}
                checked={kind === k}
                onChange={() => {
                  setKind(k);
                  setError(null);
                }}
                className="size-5 shrink-0 accent-primary"
              />
              <span>{t(k === "upi" ? "destination.kindUpi" : "destination.kindBank")}</span>
            </label>
          ))}
        </fieldset>

        {kind === "bank" ? (
          <Field label={t("destination.holderLabel")} required>
            {(c) => (
              <input
                {...c}
                type="text"
                autoComplete="off"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                className={cn(inputClassName)}
              />
            )}
          </Field>
        ) : null}

        <Field
          label={t(kind === "upi" ? "destination.upiLabel" : "destination.accountLabel")}
          hint={t(kind === "upi" ? "destination.upiHint" : "destination.accountHint")}
          required
        >
          {(c) => (
            <input
              {...c}
              type={kind === "upi" ? "text" : "password"}
              inputMode={kind === "upi" ? "email" : "numeric"}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={kind === "upi" ? 100 : 24}
              value={value}
              onChange={(e) => setValue(e.target.value)}
              className={cn(inputClassName)}
            />
          )}
        </Field>
        <Field
          label={t(kind === "upi" ? "destination.upiAgainLabel" : "destination.accountAgainLabel")}
          required
        >
          {(c) => (
            <input
              {...c}
              type="text"
              inputMode={kind === "upi" ? "email" : "numeric"}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={kind === "upi" ? 100 : 24}
              value={again}
              onChange={(e) => setAgain(e.target.value)}
              className={cn(inputClassName)}
            />
          )}
        </Field>

        {kind === "bank" ? (
          <Field label={t("destination.ifscLabel")} hint={t("destination.ifscHint")} required>
            {(c) => (
              <input
                {...c}
                type="text"
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                maxLength={11}
                value={ifsc}
                onChange={(e) => setIfsc(e.target.value)}
                className={cn(inputClassName, "uppercase")}
              />
            )}
          </Field>
        ) : null}

        {error ? (
          <ActionMessage key={error.seq} variant="error">
            {t(destinationErrorKey(error.code))}
          </ActionMessage>
        ) : null}
        <p className="sr-only" role="status">
          {pending ? t("destination.saving") : ""}
        </p>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" loading={pending}>
            {pending ? t("destination.saving") : t("destination.save")}
          </Button>
          {saved ? (
            <Button variant="outline" disabled={pending} onClick={() => setEditing(false)}>
              {t("destination.keep")}
            </Button>
          ) : null}
        </div>
      </form>
    </Card>
  );
}
