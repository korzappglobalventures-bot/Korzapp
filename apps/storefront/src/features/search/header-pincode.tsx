"use client";

import { buttonVariants, ChevronDown, inputClassName, Label, MapPin } from "@korza/ui";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { clearPincodeAction, setPincodeAction } from "./pincode-actions";
import { pageHasPincodeBox, readPincodeFlag } from "./pincode";
import { headerT, type HeaderStrings } from "./header-strings";

// The "Deliver to" control in the header of every shop page. The header is static, so the chosen pincode is read on the client from
// its readable copy (korza_pin): no request. The form is the same server action as the boxes on search, product, category, shop and
// wishlist pages and comes back to the page the visitor is on. A pincode that comes only from a customer's default address is not
// shown here (it is not a choice they made); it still drives search, product, category, shop and wishlist pages.

type CookieStoreLike = {
  addEventListener: (type: "change", cb: () => void) => void;
  removeEventListener: (type: "change", cb: () => void) => void;
};

function subscribe(onChange: () => void): () => void {
  const store = (globalThis as { cookieStore?: CookieStoreLike }).cookieStore;
  if (!store) return () => undefined;
  store.addEventListener("change", onChange);
  return () => store.removeEventListener("change", onChange);
}
const readClient = () => readPincodeFlag(document.cookie);
const readServer = () => null;

export function HeaderPincode({ strings }: { strings: HeaderStrings }) {
  const t = headerT(strings);
  const pathname = usePathname() ?? "/";
  const params = useSearchParams();
  const pin = useSyncExternalStore(subscribe, readClient, readServer);
  const inputId = useId();
  const panelId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  // Opened "with" the pincode it showed then: when the pincode changes (a successful save or remove) the panel closes by itself.
  const [openedWith, setOpenedWith] = useState<{ pin: string | null } | null>(null);
  const open = openedWith !== null && openedWith.pin === pin;
  const [dismissedAt, setDismissedAt] = useState<string | null>(null);

  // This page without the error flag: where the form comes back to.
  const rest = new URLSearchParams(params.toString());
  rest.delete("pinerr");
  const here = `${pathname}${rest.size > 0 ? `?${rest.toString()}` : ""}`;
  // A bad pincode comes back with ?pinerr=1. Pages with their own box say so themselves; elsewhere the header opens and says it.
  const invalid = params.get("pinerr") === "1" && !pageHasPincodeBox(pathname);
  const showing = open || (invalid && dismissedAt !== here);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // Escape closes the panel and gives focus back to the button.
  useEffect(() => {
    if (!showing) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpenedWith(null);
      setDismissedAt(here);
      buttonRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [showing, here]);

  function close() {
    setOpenedWith(null);
    setDismissedAt(here);
    buttonRef.current?.focus();
  }
  const errorId = `${inputId}-error`;
  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={showing}
        aria-controls={panelId}
        onClick={() => (showing ? close() : setOpenedWith({ pin }))}
        // Below 1024 px it takes the room left between the logo and the account links (basis 0, so it never pushes them to
        // a second row at 360 px) and its words shorten with an ellipsis instead; from 1024 px it is as wide as its words.
        className="inline-flex min-h-11 min-w-0 flex-[1_1_0%] items-center gap-1 rounded-md px-1.5 text-left text-sm font-semibold hover:bg-accent lg:flex-none"
      >
        <MapPin aria-hidden="true" className="size-5 shrink-0 text-primary" />
        {pin ? (
          <>
            {/* Narrow screens show only the digits (the part that matters); the full words stay the accessible name. */}
            <span className="sr-only">{t("header.deliverTo", { pincode: pin })}</span>
            <span aria-hidden="true" className="truncate tabular-nums sm:hidden">
              {pin}
            </span>
            <span aria-hidden="true" className="hidden truncate sm:inline">
              {t("header.deliverTo", { pincode: pin })}
            </span>
          </>
        ) : (
          <span className="truncate">{t("header.add")}</span>
        )}
        <ChevronDown
          aria-hidden="true"
          className="hidden size-4 shrink-0 text-muted-foreground sm:inline"
        />
      </button>
      {showing ? (
        <div id={panelId} className="order-last w-full">
          <form
            action={setPincodeAction}
            aria-label={t("pincode.label")}
            className="flex max-w-xl flex-col gap-2 rounded-xl border border-border p-3"
          >
            <input type="hidden" name="returnTo" value={here} />
            <Label htmlFor={inputId}>{t("pincode.label")}</Label>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={inputRef}
                id={inputId}
                name="pincode"
                type="text"
                inputMode="numeric"
                autoComplete="postal-code"
                maxLength={7}
                pattern="\s*[1-9][0-9]{2}\s?[0-9]{3}\s*"
                defaultValue={pin ?? ""}
                placeholder={t("pincode.placeholder")}
                aria-invalid={invalid ? true : undefined}
                aria-describedby={invalid ? errorId : undefined}
                className={`${inputClassName} w-40`}
              />
              <button type="submit" className={buttonVariants()}>
                {t("pincode.submit")}
              </button>
              {pin ? (
                <button
                  type="submit"
                  formAction={clearPincodeAction}
                  formNoValidate
                  className={buttonVariants({ variant: "outline" })}
                >
                  {t("pincode.remove")}
                </button>
              ) : null}
              <button
                type="button"
                onClick={close}
                className={buttonVariants({ variant: "outline" })}
              >
                {t("header.close")}
              </button>
            </div>
            {invalid ? (
              <p id={errorId} role="alert" className="text-sm text-destructive">
                {t("pincode.invalid")}
              </p>
            ) : (
              <p className="text-sm text-muted-foreground">
                {pin ? t("pincode.current", { pincode: pin }) : t("pincode.hint")}
              </p>
            )}
          </form>
        </div>
      ) : null}
    </>
  );
}
