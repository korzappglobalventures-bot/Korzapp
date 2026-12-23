import { buttonVariants, cn, inputClassName, Label, MapPin } from "@korza/ui";
import { clearPincodeAction, setPincodeAction } from "./pincode-actions";
import type { KnownPincode } from "./pincode-server";
import type { SearchT } from "./search-t";

/**
 * "Deliver to" on the search and product pages: a plain form (works without JavaScript) that remembers the visitor's pincode in a
 * cookie. A signed-in customer with no chosen pincode gets the one on their default address, said so in words.
 */
export function PincodeBox({
  returnTo,
  pincode,
  invalid,
  t,
  hint,
}: {
  /** The page to come back to: a search or product path (see safeReturnTo). */
  returnTo: string;
  pincode: KnownPincode | null;
  invalid: boolean;
  t: SearchT;
  /** Replaces the default hint when no pincode is known (the product page says it in terms of one shop). */
  hint?: string;
}) {
  const errorId = "pincode-error";
  // A known pincode (and no error) is said in one line; the form opens behind "Change" (native disclosure, no script).
  const collapsed = pincode !== null && !invalid;
  const status = pincode
    ? pincode.source === "address"
      ? t("pincode.fromAddress", { pincode: pincode.pincode })
      : t("pincode.current", { pincode: pincode.pincode })
    : null;
  const form = (
    <form
      action={setPincodeAction}
      aria-label={t("pincode.label")}
      className={cn(
        "flex flex-col gap-2",
        !collapsed && "w-full max-w-xl rounded-xl bg-secondary px-3 py-2.5",
      )}
    >
      <input type="hidden" name="returnTo" value={returnTo} />
      {/* One shape on every page (wave 1 T12): the label on its own row, then the field with Check beside it, which never
          drops alone to a row of its own; Check is outline, so it does not compete with the page's one primary action. */}
      <Label htmlFor="pincode-input" className="inline-flex items-center gap-1.5 font-semibold">
        {collapsed ? null : <MapPin aria-hidden="true" className="size-5 text-primary" />}
        {t("pincode.label")}
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-2">
          <input
            id="pincode-input"
            name="pincode"
            type="text"
            inputMode="numeric"
            autoComplete="postal-code"
            maxLength={7}
            pattern="\s*[1-9][0-9]{2}\s?[0-9]{3}\s*"
            defaultValue={pincode?.pincode ?? ""}
            placeholder={t("pincode.placeholder")}
            aria-invalid={invalid ? true : undefined}
            aria-describedby={invalid ? errorId : undefined}
            className={cn(inputClassName, "w-32 bg-background tabular-nums")}
          />
          <button type="submit" className={buttonVariants({ variant: "outline" })}>
            {t("pincode.submit")}
          </button>
        </span>
        {pincode?.source === "chosen" ? (
          <button
            type="submit"
            formAction={clearPincodeAction}
            formNoValidate
            className={buttonVariants({ variant: "outline" })}
          >
            {t("pincode.remove")}
          </button>
        ) : null}
      </div>
      {invalid ? (
        <p id={errorId} role="alert" className="text-sm text-destructive">
          {t("pincode.invalid")}
        </p>
      ) : collapsed ? null : (
        <p className="text-sm text-muted-foreground">{hint ?? t("pincode.hint")}</p>
      )}
    </form>
  );
  if (!collapsed) return form;
  return (
    <details className="w-full max-w-xl rounded-xl bg-secondary">
      <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-sm [&::-webkit-details-marker]:hidden">
        <MapPin aria-hidden="true" className="size-5 shrink-0 text-primary" />
        <span>{status}</span>
        <span className="font-semibold text-primary underline-offset-4 hover:underline">
          {t("pincode.change")}
        </span>
      </summary>
      <div className="px-3 pb-3">{form}</div>
    </details>
  );
}
