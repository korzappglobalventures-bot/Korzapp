import { buttonVariants, inputClassName, Label } from "@korza/ui";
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
  return (
    <form
      action={setPincodeAction}
      aria-label={t("pincode.label")}
      className="flex flex-col gap-2 rounded-xl border border-border p-3"
    >
      <input type="hidden" name="returnTo" value={returnTo} />
      <Label htmlFor="pincode-input">{t("pincode.label")}</Label>
      <div className="flex flex-wrap items-center gap-2">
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
          className={`${inputClassName} w-40`}
        />
        <button type="submit" className={buttonVariants()}>
          {t("pincode.submit")}
        </button>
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
      ) : pincode ? (
        <p className="text-sm text-muted-foreground">
          {pincode.source === "address"
            ? t("pincode.fromAddress", { pincode: pincode.pincode })
            : t("pincode.current", { pincode: pincode.pincode })}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{hint ?? t("pincode.hint")}</p>
      )}
    </form>
  );
}
