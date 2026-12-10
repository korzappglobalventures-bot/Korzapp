import { safeNextPath } from "@korza/shared";
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useTranslations } from "use-intl";
import { CodeForm } from "./code-form";
import { getVerifiedFactorId, submitCode, type MfaErrorCode } from "./mfa";

/** Returning admin: asks for the current code from the already-enrolled authenticator. */
export function VerifyForm({ next }: { next: string | undefined }) {
  const t = useTranslations("mfa");
  const router = useRouter();
  const [factor, setFactor] = useState<{ id: string } | { error: MfaErrorCode } | null>(null);

  useEffect(() => {
    let active = true;
    void getVerifiedFactorId().then((result) => {
      if (active) setFactor(result.ok ? { id: result.value } : { error: result.error });
    });
    return () => {
      active = false;
    };
  }, []);

  if (factor === null) return <p role="status">{t("verify.submitting")}</p>;
  const factorId = "id" in factor ? factor.id : null;

  return (
    <CodeForm
      submitLabel={t("verify.submit")}
      busyLabel={t("verify.submitting")}
      disabled={factorId === null}
      initialError={"error" in factor ? factor.error : undefined}
      onSubmit={async (code) => {
        if (!factorId) return { ok: false, error: "no_factor" };
        const result = await submitCode(factorId, code);
        if (result.ok) router.history.replace(safeNextPath(next, "/"));
        return result;
      }}
    />
  );
}
