import { OTP_LENGTH, OTP_RESEND_COOLDOWN_SECONDS, safeNextPath } from "@korza/shared";
import { AuthShell, PhoneOtpForm, buildAuthMessages, type AuthMessages } from "@korza/ui";
import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useMemo } from "react";
import { useTranslations } from "use-intl";
import { sendOtp, verifyOtp } from "../features/auth/actions";
import { useLocale } from "../i18n/locale-provider";
import { supabase } from "../lib/supabase";

const HOME = "/";

export const Route = createFileRoute("/login")({
  // Keep the raw value; safeNextPath validates it where it is used.
  validateSearch: (search: Record<string, unknown>): { next?: string } =>
    typeof search.next === "string" ? { next: search.next } : {},
  beforeLoad: async ({ search }) => {
    const { data } = await supabase.auth.getSession();
    if (data.session) throw redirect({ href: safeNextPath(search.next, HOME) });
  },
  component: LoginPage,
});

function LoginPage() {
  const { next } = Route.useSearch();
  const navigate = useNavigate();
  const t = useTranslations("auth");
  const tc = useTranslations("common");
  const { locale, setLocale } = useLocale();
  const messages: AuthMessages = useMemo(
    () => buildAuthMessages((key, values) => t(key as never, values as never), OTP_LENGTH),
    [t],
  );
  const other = locale === "hi" ? { code: "en", label: "English" } : { code: "hi", label: "हिन्दी" };

  return (
    <AuthShell
      brand={<span className="text-xl font-semibold">{tc("brand")}</span>}
      footer={
        <button
          type="button"
          lang={other.code}
          className="min-h-12 px-3 underline underline-offset-4"
          onClick={() => setLocale(other.code as "en" | "hi")}
        >
          {other.label}
        </button>
      }
    >
      <PhoneOtpForm
        messages={messages}
        otpLength={OTP_LENGTH}
        resendCooldownSeconds={OTP_RESEND_COOLDOWN_SECONDS}
        onSendOtp={sendOtp}
        onVerifyOtp={verifyOtp}
        onSuccess={() => {
          void navigate({ href: safeNextPath(next, HOME), replace: true });
        }}
      />
    </AuthShell>
  );
}
