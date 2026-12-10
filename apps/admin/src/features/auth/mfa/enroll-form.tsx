import { safeNextPath } from "@korza/shared";
import { Button } from "@korza/ui";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { useTranslations } from "use-intl";
import { CodeForm } from "./code-form";
import {
  startEnrollment,
  submitCode,
  type EnrollSetup,
  type MfaErrorCode,
  type MfaResult,
} from "./mfa";

/** First-time TOTP setup: QR code, manual key, then the first code to prove the app works. */
export function EnrollForm({ next }: { next: string | undefined }) {
  const t = useTranslations("mfa");
  const router = useRouter();
  const [setup, setSetup] = useState<EnrollSetup | MfaErrorCode | null>(null);
  const [attempt, setAttempt] = useState(0);
  // One enrolment per attempt, even if the effect runs twice (StrictMode).
  const started = useRef<{ attempt: number; promise: Promise<MfaResult<EnrollSetup>> } | null>(
    null,
  );

  useEffect(() => {
    let active = true;
    if (started.current?.attempt !== attempt) {
      started.current = { attempt, promise: startEnrollment() };
    }
    void started.current.promise.then((result) => {
      if (active) setSetup(result.ok ? result.value : result.error);
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  if (setup === null) return <p role="status">{t("enroll.preparing")}</p>;
  if (typeof setup === "string") {
    return (
      <div className="space-y-4">
        <p role="alert">{setup === "no_email" ? t("enroll.noEmail") : t("enroll.startFailed")}</p>
        <Button
          type="button"
          block
          onClick={() => {
            setSetup(null);
            setAttempt((n) => n + 1);
          }}
        >
          {t("enroll.retry")}
        </Button>
      </div>
    );
  }

  return (
    <CodeForm
      submitLabel={t("enroll.submit")}
      busyLabel={t("enroll.submitting")}
      onSubmit={async (code) => {
        const result = await submitCode(setup.factorId, code);
        if (result.ok) router.history.replace(safeNextPath(next, "/"));
        return result;
      }}
    >
      <div className="space-y-3">
        <img
          src={setup.qrCode}
          alt={t("enroll.qrAlt")}
          width={192}
          height={192}
          className="mx-auto size-48 rounded-md border border-border bg-white p-2"
        />
        <p className="text-sm text-muted-foreground">{t("enroll.manualHint")}</p>
        <p className="font-mono text-base break-all select-all">
          {setup.secret.replace(/(.{4})/g, "$1 ").trim()}
        </p>
      </div>
    </CodeForm>
  );
}
