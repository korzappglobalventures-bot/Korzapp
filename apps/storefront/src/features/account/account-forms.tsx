"use client";

import { Button, Card, Field, focusFirstInvalid, FormMessage, Input } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useRef, useState } from "react";
import { signOut } from "../auth/actions";
import { setDefaultAddress, signOutEverywhere, updateProfile } from "./actions";
import type { ActionState, Profile } from "./types";

const KNOWN = [
  "network",
  "not_authenticated",
  "forbidden",
  "invalid_input",
  "not_found",
  "rate_limited",
  "invalid_state",
];
/** Message key (in `privacy`) for an error code; unknown codes get the generic message. */
export const errorKey = (code: string) =>
  KNOWN.includes(code) ? `errors.${code}` : "errors.generic";

const IDLE: ActionState = { status: "idle" };

/** "+919876543210" -> "+91 98765 43210" */
function showPhone(e164: string | null): string {
  if (!e164) return "";
  const m = /^\+91(\d{5})(\d{5})$/.exec(e164);
  return m ? `+91 ${m[1]} ${m[2]}` : e164;
}

export function ProfileForm({ profile, locale }: { profile: Profile; locale: string }) {
  const t = useTranslations("privacy");
  const [state, action, pending] = useActionState(updateProfile, IDLE);
  const formRef = useRef<HTMLFormElement>(null);
  const field =
    state.status === "error" && state.code === "invalid_input" ? state.field : undefined;
  const seq = state.status === "idle" ? 0 : state.seq;
  // A field the server refused: focus it (wave 1 T1).
  useEffect(() => {
    if (field) focusFirstInvalid(formRef.current);
  }, [seq, field]);

  return (
    <Card className="p-4">
      <form ref={formRef} action={action} noValidate className="flex flex-col gap-4">
        <input type="hidden" name="locale" value={locale} />
        <h2 className="text-lg font-semibold">{t("profile.heading")}</h2>
        <Field label={t("profile.phone")} hint={t("profile.phoneHint")}>
          {/* Read only: a muted fill and no border emphasis, so it does not look editable. */}
          {(c) => (
            <Input
              {...c}
              value={showPhone(profile.phoneE164)}
              readOnly
              className="max-w-sm border-transparent bg-muted text-muted-foreground"
            />
          )}
        </Field>
        <Field
          label={t("profile.name")}
          hint={t("profile.nameHint")}
          error={field === "display_name" ? t("errors.name") : undefined}
        >
          {(c) => (
            <Input
              {...c}
              name="name"
              autoComplete="name"
              maxLength={80}
              defaultValue={profile.displayName ?? ""}
              className="max-w-md"
            />
          )}
        </Field>
        <Field
          label={t("profile.email")}
          hint={
            profile.email
              ? `${t("profile.emailNotVerified")}. ${t("profile.emailHint")}`
              : t("profile.emailHint")
          }
          error={field === "email" ? t("errors.email") : undefined}
        >
          {(c) => (
            <Input
              {...c}
              name="email"
              type="email"
              autoComplete="email"
              maxLength={254}
              defaultValue={profile.email ?? ""}
              className="max-w-md"
            />
          )}
        </Field>
        {/* The result sits beside the button that was pressed (wave 1 T1). */}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={pending}>
            {pending ? t("profile.saving") : t("profile.save")}
          </Button>
          <FormMessage key={seq} tone={state.status === "ok" ? "success" : "error"}>
            {state.status === "ok"
              ? t("profile.saved")
              : state.status === "error" && !field
                ? t(errorKey(state.code))
                : null}
          </FormMessage>
        </div>
      </form>
    </Card>
  );
}

/** Plain sign out, and "sign out on all devices" behind an inline confirmation (no modal). */
export function SessionCard({ locale }: { locale: string }) {
  const t = useTranslations("privacy");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const openerRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  useEffect(() => {
    if (confirming) headingRef.current?.focus();
    else if (wasOpen.current) openerRef.current?.focus();
    wasOpen.current = confirming;
  }, [confirming]);

  return (
    <Card className="flex flex-col gap-3 p-4">
      <h2 className="text-lg font-semibold">{t("session.heading")}</h2>
      <form action={signOut.bind(null, locale)}>
        <Button type="submit" variant="outline">
          {t("session.signOut")}
        </Button>
      </form>
      {!confirming ? (
        <div>
          <Button
            ref={openerRef}
            type="button"
            variant="outline"
            onClick={() => setConfirming(true)}
          >
            {t("session.signOutAll")}
          </Button>
        </div>
      ) : (
        <form
          action={signOutEverywhere.bind(null, locale)}
          onSubmit={() => setBusy(true)}
          className="flex flex-col gap-3 rounded-md border border-border bg-muted/50 p-3"
          aria-labelledby="signout-all-heading"
        >
          <h3
            id="signout-all-heading"
            ref={headingRef}
            tabIndex={-1}
            className="text-base font-semibold outline-offset-2 focus-visible:outline-2 focus-visible:outline-ring"
          >
            {t("session.signOutAll")}
          </h3>
          <p className="text-sm text-muted-foreground">{t("session.signOutAllBody")}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="destructive" loading={busy}>
              {busy ? t("session.signingOutAll") : t("session.signOutAllYes")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirming(false)}
            >
              {t("session.signOutAllKeep")}
            </Button>
          </div>
        </form>
      )}
    </Card>
  );
}

/** "Make default" for one saved address. */
export function MakeDefault({ addressId, name }: { addressId: string; name: string }) {
  const t = useTranslations("privacy");
  const [state, action, pending] = useActionState(setDefaultAddress, IDLE);
  return (
    <form action={action} className="flex flex-col gap-1">
      <input type="hidden" name="addressId" value={addressId} />
      <Button
        type="submit"
        variant="outline"
        loading={pending}
        aria-label={t("addresses.setDefaultLabel", { name })}
      >
        {pending ? t("addresses.settingDefault") : t("addresses.setDefault")}
      </Button>
      {state.status === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          {t(errorKey(state.code))}
        </p>
      ) : null}
    </form>
  );
}
