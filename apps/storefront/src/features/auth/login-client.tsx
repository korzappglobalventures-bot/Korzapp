"use client";

import { PhoneOtpForm, buildAuthMessages, type AuthMessages } from "@korza/ui";
import { OTP_LENGTH, OTP_RESEND_COOLDOWN_SECONDS, safeNextPath } from "@korza/shared";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useMemo } from "react";
import { sendOtp, verifyOtp } from "./actions";

export function LoginClient({ locale, next }: { locale: string; next: string | undefined }) {
  const t = useTranslations("auth");
  const router = useRouter();
  const messages: AuthMessages = useMemo(
    () => buildAuthMessages((key, values) => t(key as never, values as never), OTP_LENGTH),
    [t],
  );
  const home = locale === "hi" ? "/hi/account" : "/account";

  return (
    <PhoneOtpForm
      messages={messages}
      otpLength={OTP_LENGTH}
      resendCooldownSeconds={OTP_RESEND_COOLDOWN_SECONDS}
      onSendOtp={sendOtp}
      onVerifyOtp={verifyOtp}
      onSuccess={() => {
        router.replace(safeNextPath(next, home));
        router.refresh();
      }}
    />
  );
}
