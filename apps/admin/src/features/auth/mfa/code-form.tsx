import { Button, DigitsInput, Field } from "@korza/ui";
import { useRef, useState, type ReactNode } from "react";
import { useTranslations } from "use-intl";
import { MFA_CODE_LENGTH, type MfaErrorCode, type MfaResult } from "./mfa";

const ERROR_KEYS = {
  invalid_code: "code.invalid",
  wrong_code: "code.wrong",
  expired: "code.expired",
  rate_limited: "code.rateLimited",
  network: "code.network",
  unavailable: "code.unavailable",
  no_factor: "code.noFactor",
  no_email: "code.unavailable", // only raised by enrolment start; never shown here
} as const satisfies Record<MfaErrorCode, string>;

/** The 6-digit code field and submit button shared by enrolment and verification. */
export function CodeForm({
  submitLabel,
  busyLabel,
  disabled,
  initialError,
  onSubmit,
  children,
}: {
  submitLabel: string;
  busyLabel: string;
  disabled?: boolean | undefined;
  initialError?: MfaErrorCode | undefined;
  onSubmit: (code: string) => Promise<MfaResult>;
  children?: ReactNode;
}) {
  const t = useTranslations("mfa");
  const [code, setCode] = useState("");
  const [error, setError] = useState<MfaErrorCode | undefined>(initialError);
  const [pending, setPending] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (pending) return;
        setError(undefined);
        setPending(true);
        const result = await onSubmit(code);
        setPending(false);
        if (!result.ok) {
          setError(result.error);
          setCode("");
          inputRef.current?.focus();
        }
      }}
    >
      {children}
      <Field
        label={t("code.label")}
        hint={t("code.hint")}
        error={error ? t(ERROR_KEYS[error]) : undefined}
        required
      >
        {(control) => (
          <DigitsInput
            {...control}
            ref={inputRef}
            value={code}
            onValueChange={setCode}
            maxDigits={MFA_CODE_LENGTH}
            autoComplete="one-time-code"
            disabled={disabled}
          />
        )}
      </Field>
      <Button type="submit" block loading={pending} disabled={disabled}>
        {pending ? busyLabel : submitLabel}
      </Button>
    </form>
  );
}
