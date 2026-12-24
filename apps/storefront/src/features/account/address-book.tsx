"use client";

import type { Locale } from "@korza/i18n";
import { Button } from "@korza/ui";
import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import type { AddressItem } from "../checkout/address-types";
import { AddressForm, DeleteAddress, showPhone } from "../checkout/address-section";
import { stateName } from "../checkout/india-states";
import { MakeDefault } from "./account-forms";

/** The account page's address book: list, add, edit, delete, make default. Reuses the checkout address form and delete confirmation. */
export function AddressBook({ locale, addresses }: { locale: Locale; addresses: AddressItem[] }) {
  const tc = useTranslations("checkout");
  const t = useTranslations("privacy");
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const returnFocusTo = useRef<string | null>(null);
  const editing = addresses.find((a) => a.addressId === editingId);

  useEffect(() => {
    if (editingId !== null || !returnFocusTo.current) return;
    document.getElementById(returnFocusTo.current)?.focus();
    returnFocusTo.current = null;
  }, [editingId]);

  function closeEdit() {
    if (editingId) returnFocusTo.current = `edit-${editingId}`;
    setEditingId(null);
  }
  const saved = () => {
    setAdding(false);
    closeEdit();
  };
  const showForm = (adding || addresses.length === 0) && editingId === null;

  return (
    <div className="flex flex-col gap-3">
      {addresses.length === 0 ? (
        <p className="rounded-md border border-border bg-muted/50 p-3 text-sm">
          {t("addresses.none")}
        </p>
      ) : null}
      {/* Add first: on a phone the end of a long list is far down (storefront-buy-help-14). */}
      {showForm ? (
        <AddressForm
          locale={locale}
          t={tc}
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
          {tc("address.add")}
        </Button>
      )}
      {addresses.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {addresses.map((a) => (
            <li key={a.addressId}>
              {a.addressId === editingId && editing ? (
                <AddressForm
                  locale={locale}
                  t={tc}
                  address={editing}
                  onSaved={saved}
                  onCancel={closeEdit}
                />
              ) : (
                <div className="flex flex-col gap-3 rounded-md border border-border p-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="flex flex-col gap-0.5">
                    <span className="font-medium">
                      {a.name}
                      {a.isDefault ? (
                        <span className="ml-2 text-sm font-normal text-muted-foreground">
                          {t("addresses.defaultBadge")}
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
                  </div>
                  <div className="flex flex-wrap items-start gap-2">
                    {!a.isDefault ? <MakeDefault addressId={a.addressId} name={a.name} /> : null}
                    <Button
                      id={`edit-${a.addressId}`}
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setAdding(false);
                        setEditingId(a.addressId);
                      }}
                      aria-label={tc("address.editLabel", { name: a.name })}
                    >
                      {tc("address.edit")}
                    </Button>
                    <div className="ml-auto sm:ml-4">
                      <DeleteAddress addressId={a.addressId} name={a.name} t={tc} />
                    </div>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
