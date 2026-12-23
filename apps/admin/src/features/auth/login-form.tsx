import { OTP_LENGTH, OTP_RESEND_COOLDOWN_SECONDS, safeNextPath } from "@korza/shared";
import { PhoneOtpForm, buildAuthMessages, type AuthMessages } from "@korza/ui";
import { useRouter } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTranslations } from "use-intl";
import { sendOtp, verifyOtp } from "./actions";

export function LoginForm({ next }: { next: string | undefined }) {
  const t = useTranslations("auth");
  const router = useRouter();
  const messages: AuthMessages = useMemo(() => {
    const shared = buildAuthMessages((key, values) => t(key as never, values as never), OTP_LENGTH);
    // Staff accounts are granted, never self-created: the shared hint ("New here? We'll create your account") is the
    // shopper's and seller's; the admin app says how to get access instead.
    return {
      ...shared,
      phone: { ...shared.phone, hint: t("phone.adminHint", { length: OTP_LENGTH }) },
    };
  }, [t]);

  return (
    <PhoneOtpForm
      messages={messages}
      otpLength={OTP_LENGTH}
      resendCooldownSeconds={OTP_RESEND_COOLDOWN_SECONDS}
      onSendOtp={sendOtp}
      onVerifyOtp={verifyOtp}
      onSuccess={() => {
        // safeNextPath only returns same-origin paths; it may carry a query string, so go through
        // history rather than the typed route table.
        router.history.replace(safeNextPath(next, "/"));
      }}
    />
  );
}
