"use client";

import type { Locale } from "@korza/i18n";
import { toNationalDigits } from "@korza/shared";
import {
  Button,
  Checkbox,
  DigitsInput,
  Field,
  focusFirstInvalid,
  FormMessage,
  Input,
  Select,
} from "@korza/ui";
import { useTranslations } from "next-intl";
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { errorMessageKey } from "../cart/errors";
import { deleteAddress, saveAddress } from "./address-actions";
import {
  ADDRESS_FIELDS,
  type AddressField,
  type AddressItem,
  type DeleteAddressState,
  type SaveAddressState,
} from "./address-types";
import { type Pin, type PinFailure, readBrowserPin } from "./address-pin";
import { sortedStates, stateName } from "./india-states";

type T = ReturnType<typeof useTranslations>;

const EMPTY = {
  name: "",
  phone: "",
  line1: "",
  line2: "",
  landmark: "",
  city: "",
  state: "",
  pincode: "",
} satisfies Record<AddressField, string>;

/** "+919876543210" -> "+91 98765 43210" */
export function showPhone(e164: string): string {
  const n = toNationalDigits(e164);
  return n.length === 10 ? `+91 ${n.slice(0, 5)} ${n.slice(5)}` : e164;
}

export function DeleteAddress({ addressId, name, t }: { addressId: string; name: string; t: T }) {
  const [state, formAction, pending] = useActionState<DeleteAddressState, FormData>(deleteAddress, {
    status: "idle",
  });
  const [confirming, setConfirming] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirming) keepRef.current?.focus();
  }, [confirming]);

  if (!confirming) {
    return (
      <div className="flex flex-col gap-2">
        {/* A quiet destructive text button, set apart from Edit (the confirmation step carries the filled one). */}
        <Button
          type="button"
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => setConfirming(true)}
          aria-label={t("address.deleteLabel", { name })}
        >
          {t("address.delete")}
        </Button>
        {state.status === "error" ? (
          <p role="alert" className="text-sm text-destructive">
            {t(errorMessageKey(state.code))}
          </p>
        ) : null}
      </div>
    );
  }
  return (
    <form
      action={formAction}
      className="flex flex-col gap-2 rounded-md border border-border bg-muted/50 p-3"
    >
      <input type="hidden" name="addressId" value={addressId} />
      <p className="text-sm font-medium">{t("address.deleteConfirm", { name })}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="destructive" loading={pending}>
          {pending ? t("address.deleting") : t("address.deleteYes")}
        </Button>
        <Button ref={keepRef} type="button" variant="outline" onClick={() => setConfirming(false)}>
          {t("address.deleteKeep")}
        </Button>
      </div>
      {state.status === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          {t(errorMessageKey(state.code))}
        </p>
      ) : null}
    </form>
  );
}

function valuesOf(a: AddressItem | undefined): Record<AddressField, string> {
  if (!a) return EMPTY;
  return {
    name: a.name,
    phone: toNationalDigits(a.phoneE164),
    line1: a.line1,
    line2: a.line2 ?? "",
    landmark: a.landmark ?? "",
    city: a.city,
    state: a.stateCode,
    pincode: a.pincode,
  };
}

/** Add form (no `address`) or edit form (pre-filled from `address`; submits its id). */
export function AddressForm({
  locale,
  t,
  address,
  onSaved,
  onCancel,
}: {
  locale: Locale;
  t: T;
  address?: AddressItem;
  onSaved: (addressId: string) => void;
  onCancel: (() => void) | null;
}) {
  const editing = address !== undefined;
  const [state, formAction, pending] = useActionState<SaveAddressState, FormData>(saveAddress, {
    status: "idle",
  });
  const [values, setValues] = useState<Record<AddressField, string>>(() => valuesOf(address));
  const set = (f: AddressField) => (v: string) => setValues((cur) => ({ ...cur, [f]: v }));
  const states = useMemo(() => sortedStates(locale), [locale]);

  // The optional delivery pin: only what this form captured is sent. An edit without a new pin keeps the stored one
  // (unless the place itself changes, which the database handles); "Remove pin" asks for it to be cleared.
  const [pin, setPin] = useState<Pin | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const [pinFailure, setPinFailure] = useState<PinFailure | null>(null);
  const [pinCleared, setPinCleared] = useState(false);
  const hadPin = editing && address.hasGeo && !pinCleared;
  const takePin = async () => {
    setPinBusy(true);
    setPinFailure(null);
    const r = await readBrowserPin(typeof navigator === "undefined" ? null : navigator.geolocation);
    setPinBusy(false);
    if (r.ok) {
      setPin(r.pin);
      setPinCleared(false);
    } else {
      setPinFailure(r.reason);
    }
  };

  const refs = useRef<Partial<Record<AddressField, HTMLInputElement | HTMLSelectElement | null>>>(
    {},
  );
  const bind = (f: AddressField) => (el: HTMLInputElement | HTMLSelectElement | null) => {
    refs.current[f] = el;
  };

  // Editing: the form replaces the address card, so move focus into it.
  useEffect(() => {
    if (editing) refs.current.name?.focus();
  }, [editing]);

  // Errors: focus and centre the first invalid field (wave 1 T1); a general error is announced beside the button.
  const formRef = useRef<HTMLFormElement>(null);
  const seq = state.status === "idle" ? 0 : state.seq;
  const fieldErrors = state.status === "error" ? state.fieldErrors : undefined;
  useEffect(() => {
    if (fieldErrors && ADDRESS_FIELDS.some((f) => fieldErrors[f])) {
      focusFirstInvalid(formRef.current);
    }
  }, [seq, fieldErrors]);

  // Saved: hand the saved address to the picker.
  const savedId = state.status === "ok" ? state.addressId : null;
  const handledSeq = useRef(0);
  useEffect(() => {
    if (!savedId || handledSeq.current === seq) return;
    handledSeq.current = seq; // once per result: a later radio choice must not be overridden
    onSaved(savedId); // the parent closes this form (add or edit), so no reset is needed
  }, [seq, savedId, onSaved]);

  const err = (f: AddressField) => {
    const kind = fieldErrors?.[f];
    return kind ? t(`address.fieldError.${f}.${kind}`) : undefined;
  };
  const generalError = state.status === "error" && !fieldErrors ? state.code : null;

  return (
    <form
      ref={formRef}
      action={formAction}
      noValidate
      className="flex flex-col gap-4 rounded-md border border-border p-4"
    >
      <h3 className="text-base font-semibold">
        {editing ? t("address.editHeading") : t("address.formHeading")}
      </h3>
      {editing ? <input type="hidden" name="addressId" value={address.addressId} /> : null}

      <Field label={t("address.name")} required error={err("name")}>
        {(c) => (
          <Input
            {...c}
            ref={bind("name")}
            name="name"
            autoComplete="name"
            value={values.name}
            onChange={(e) => set("name")(e.target.value)}
            maxLength={120}
          />
        )}
      </Field>

      <Field label={t("address.phone")} hint={t("address.phoneHint")} required error={err("phone")}>
        {(c) => (
          <div className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className="inline-flex h-11 shrink-0 items-center rounded-md border border-input bg-muted px-3 text-base"
            >
              +91
            </span>
            <DigitsInput
              {...c}
              ref={bind("phone")}
              name="phone"
              autoComplete="tel-national"
              value={values.phone}
              onValueChange={set("phone")}
              maxDigits={10}
              sanitize={toNationalDigits}
            />
          </div>
        )}
      </Field>

      <Field label={t("address.line1")} hint={t("address.line1Hint")} required error={err("line1")}>
        {(c) => (
          <Input
            {...c}
            ref={bind("line1")}
            name="line1"
            autoComplete="address-line1"
            value={values.line1}
            onChange={(e) => set("line1")(e.target.value)}
            maxLength={120}
          />
        )}
      </Field>

      <Field label={t("address.line2")} error={err("line2")}>
        {(c) => (
          <Input
            {...c}
            ref={bind("line2")}
            name="line2"
            autoComplete="address-line2"
            value={values.line2}
            onChange={(e) => set("line2")(e.target.value)}
            maxLength={120}
          />
        )}
      </Field>

      <Field label={t("address.landmark")} hint={t("address.landmarkHint")} error={err("landmark")}>
        {(c) => (
          <Input
            {...c}
            ref={bind("landmark")}
            name="landmark"
            autoComplete="off"
            value={values.landmark}
            onChange={(e) => set("landmark")(e.target.value)}
            maxLength={120}
          />
        )}
      </Field>

      <Field label={t("address.city")} required error={err("city")}>
        {(c) => (
          <Input
            {...c}
            ref={bind("city")}
            name="city"
            autoComplete="address-level2"
            value={values.city}
            onChange={(e) => set("city")(e.target.value)}
            maxLength={120}
          />
        )}
      </Field>

      <Field label={t("address.state")} required error={err("state")}>
        {(c) => (
          <Select
            {...c}
            ref={bind("state")}
            name="state"
            autoComplete="address-level1"
            value={values.state}
            onChange={(e) => set("state")(e.target.value)}
          >
            <option value="">{t("address.statePlaceholder")}</option>
            {states.map((s) => (
              <option key={s.code} value={s.code}>
                {locale === "hi" ? s.nameHi : s.name} ({s.code})
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label={t("address.pincode")} required error={err("pincode")}>
        {(c) => (
          <DigitsInput
            {...c}
            ref={bind("pincode")}
            name="pincode"
            autoComplete="postal-code"
            value={values.pincode}
            onValueChange={set("pincode")}
            maxDigits={6}
            className="max-w-40"
          />
        )}
      </Field>

      <fieldset className="flex flex-col gap-2 rounded-md border border-border p-3">
        <legend className="px-1 text-sm font-medium">{t("address.pinHeading")}</legend>
        <p className="text-sm text-muted-foreground">{t("address.pinHint")}</p>
        {pin ? <input type="hidden" name="pinLat" value={pin.lat} /> : null}
        {pin ? <input type="hidden" name="pinLng" value={pin.lng} /> : null}
        {pin && pin.accuracyM !== null ? (
          <input type="hidden" name="pinAcc" value={pin.accuracyM} />
        ) : null}
        {!pin && pinCleared ? <input type="hidden" name="clearPin" value="1" /> : null}
        <div role="status" aria-live="polite" className="text-sm">
          {pinBusy
            ? t("address.pinLocating")
            : pin
              ? t("address.pinSet", { meters: pin.accuracyM ?? 0 })
              : pinCleared
                ? t("address.pinRemoved")
                : hadPin
                  ? t("address.pinSetSaved")
                  : null}
        </div>
        {pinFailure ? (
          <p role="alert" className="text-sm text-destructive">
            {t(`address.pinError.${pinFailure}`)}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" onClick={takePin} disabled={pinBusy}>
            {pin || hadPin ? t("address.pinUpdate") : t("address.pinButton")}
          </Button>
          {pin || hadPin ? (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setPin(null);
                setPinCleared(true);
              }}
            >
              {t("address.pinRemove")}
            </Button>
          ) : null}
        </div>
      </fieldset>

      {editing ? (
        <Checkbox
          name="makeDefault"
          defaultChecked={address.isDefault}
          disabled={address.isDefault}
          label={t("address.makeDefault")}
        />
      ) : null}

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={pending}>
            {pending ? t("address.saving") : editing ? t("address.saveEdit") : t("address.save")}
          </Button>
          {onCancel ? (
            <Button type="button" variant="outline" onClick={onCancel}>
              {t("address.cancel")}
            </Button>
          ) : null}
        </div>
        {/* A general failure is announced right under the buttons (wave 1 T1). */}
        <FormMessage key={seq} tone="error">
          {generalError ? t(errorMessageKey(generalError)) : null}
        </FormMessage>
      </div>
    </form>
  );
}

/**
 * Checkout section 1. Saved addresses as a radio list (the default is preselected by the parent)
 * and an add form. Lives OUTSIDE the place-order <form> (forms cannot nest); the parent passes the
 * chosen id to the order form as a hidden field.
 */
export function AddressSection({
  locale,
  addresses,
  selectedId,
  onSelect,
}: {
  locale: Locale;
  addresses: AddressItem[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const t = useTranslations("checkout");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  // With a chosen address only that one is shown, plus a toggle for the rest. It never collapses by itself: arrow keys move
  // a radio selection, so hiding the list on change would yank it from under a keyboard user.
  const [showAll, setShowAll] = useState(false);
  const collapsible = addresses.length > 1 && addresses.some((a) => a.addressId === selectedId);
  const visible =
    collapsible && !showAll
      ? addresses.filter((a) => a.addressId === selectedId || a.addressId === editingId)
      : addresses;
  const showForm = (adding || addresses.length === 0) && editingId === null;
  const editingAddress = addresses.find((a) => a.addressId === editingId);
  const returnFocusTo = useRef<string | null>(null);

  // After closing an edit form, put focus back on that address's Edit button.
  useEffect(() => {
    if (editingId !== null || !returnFocusTo.current) return;
    document.getElementById(returnFocusTo.current)?.focus();
    returnFocusTo.current = null;
  }, [editingId]);

  function closeEdit() {
    if (editingId) returnFocusTo.current = `edit-${editingId}`;
    setEditingId(null);
  }

  function saved(id: string) {
    onSelect(id);
    setAdding(false);
    closeEdit();
  }

  return (
    <div className="flex flex-col gap-3">
      {addresses.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm text-muted-foreground">
            {t("address.chooseLegend")}
          </legend>
          {visible.map((a) => {
            const id = `addr-${a.addressId}`;
            if (a.addressId === editingId && editingAddress) {
              return (
                <AddressForm
                  key={a.addressId}
                  locale={locale}
                  t={t}
                  address={editingAddress}
                  onSaved={saved}
                  onCancel={closeEdit}
                />
              );
            }
            return (
              <div
                key={a.addressId}
                className="flex flex-col gap-3 rounded-xl border border-border p-3 has-checked:border-primary has-checked:bg-primary/5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="flex min-h-11 items-start gap-3">
                  <input
                    id={id}
                    type="radio"
                    name="address"
                    value={a.addressId}
                    checked={selectedId === a.addressId}
                    onChange={() => onSelect(a.addressId)}
                    className="mt-1 size-5 shrink-0 accent-primary"
                  />
                  <label htmlFor={id} className="flex flex-col gap-0.5">
                    <span className="font-medium">
                      {a.name}
                      {a.isDefault ? (
                        <span className="ml-2 text-sm font-normal text-muted-foreground">
                          {t("address.defaultBadge")}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-sm">
                      {[a.line1, a.line2, a.landmark].filter(Boolean).join(", ")}
                    </span>
                    <span className="text-sm">
                      {a.city}, {stateName(a.stateCode, locale)} {a.pincode}
                    </span>
                    <span className="text-sm text-muted-foreground">{showPhone(a.phoneE164)}</span>
                  </label>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  <Button
                    id={`edit-${a.addressId}`}
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setAdding(false);
                      setEditingId(a.addressId);
                    }}
                    aria-label={t("address.editLabel", { name: a.name })}
                  >
                    {t("address.edit")}
                  </Button>
                  <DeleteAddress addressId={a.addressId} name={a.name} t={t} />
                </div>
              </div>
            );
          })}
        </fieldset>
      ) : (
        <p className="rounded-md border border-border bg-muted/50 p-3 text-sm">
          {t("address.none")}
        </p>
      )}

      {collapsible && editingId === null ? (
        <Button
          type="button"
          variant="link"
          className="self-start"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
        >
          {showAll ? t("address.showFewer") : t("address.showAll", { count: addresses.length - 1 })}
        </Button>
      ) : null}

      {showForm ? (
        <AddressForm
          locale={locale}
          t={t}
          onSaved={saved}
          onCancel={addresses.length > 0 ? () => setAdding(false) : null}
        />
      ) : (
        <Button
          type="button"
          variant="outline"
          className="self-start"
          onClick={() => {
            setEditingId(null);
            setAdding(true);
          }}
        >
          {t("address.add")}
        </Button>
      )}
    </div>
  );
}
