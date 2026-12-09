// The text the sign-in form needs, as plain strings and small functions, so the form works with
// ANY i18n library (next-intl in the storefront, use-intl in the seller and admin apps). Each app
// builds this once from its own translator; the form never imports an i18n library.

export interface AuthMessages {
  phone: {
    title: string;
    label: string;
    hint: string;
    submit: string;
    submitting: string;
    invalid: string;
  };
  otp: {
    title: string;
    /** `phone` is the number as the user typed it, grouped: "98765 43210". */
    description: (phone: string) => string;
    label: string;
    submit: string;
    submitting: string;
    resend: string;
    resendIn: (seconds: number) => string;
    resent: string;
    changeNumber: string;
    invalid: string;
  };
  success: string;
  /** Keyed by the AuthErrorCode vocabulary in @korza/shared. `unavailable` is the fallback. */
  errors: Record<string, string> & { unavailable: string };
}

/** A translator scoped to the `auth` namespace: `t("phone.title")`, `t("otp.resendIn", { seconds })`. */
export type AuthTranslate = (key: string, values?: Record<string, string | number>) => string;

const ERROR_CODES = [
  "invalid_phone",
  "invalid_code",
  "rate_limited",
  "unavailable",
  "network",
] as const;

export function buildAuthMessages(t: AuthTranslate, otpLength: number): AuthMessages {
  const length = otpLength;
  return {
    phone: {
      title: t("phone.title"),
      label: t("phone.label"),
      hint: t("phone.hint", { length }),
      submit: t("phone.submit"),
      submitting: t("phone.submitting"),
      invalid: t("phone.invalid"),
    },
    otp: {
      title: t("otp.title"),
      description: (phone) => t("otp.description", { length, phone: `+91 ${phone}` }),
      label: t("otp.label", { length }),
      submit: t("otp.submit"),
      submitting: t("otp.submitting"),
      resend: t("otp.resend"),
      resendIn: (seconds) => t("otp.resendIn", { seconds }),
      resent: t("otp.resent"),
      changeNumber: t("otp.changeNumber"),
      invalid: t("otp.invalid", { length }),
    },
    success: t("success"),
    errors: Object.fromEntries(
      ERROR_CODES.map((code) => [code, t(`errors.${code}`)]),
    ) as AuthMessages["errors"],
  };
}
