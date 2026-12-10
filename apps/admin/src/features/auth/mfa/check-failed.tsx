import { Button } from "@korza/ui";
import { useRouter } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { SignOutButton } from "../sign-out-button";

/** Shown when the assurance level could not be read: fail closed, offer Retry and Sign out. */
export function MfaCheckFailed() {
  const t = useTranslations("account");
  const router = useRouter();
  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-md space-y-4 p-6 outline-none">
      <h1 className="text-xl font-semibold">{t("checkFailedTitle")}</h1>
      <p>{t("checkFailedBody")}</p>
      <Button type="button" onClick={() => router.invalidate()}>
        {t("retry")}
      </Button>
      <SignOutButton size="default" />
    </main>
  );
}
