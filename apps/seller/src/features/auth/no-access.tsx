import { Alert, Button, buttonVariants } from "@korza/ui";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { signOut } from "./actions";
import { SUPPORT_CONTACT } from "./support-contact";

// Shown inside the authed layout instead of the app in two different situations, which must not
// look alike: "denied" (the check worked and this number has no seller account) and "error" (the
// check itself failed, so nothing is known). Content routes are not rendered in either case.
export function NoAccess({ reason }: { reason: "denied" | "error" }) {
  const t = useTranslations("account");
  const navigate = useNavigate();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const denied = reason === "denied";

  const signOutButton = (
    <Button
      type="button"
      variant="outline"
      size="lg"
      block
      loading={pending}
      onClick={async () => {
        setPending(true);
        await signOut();
        await navigate({ to: "/login", replace: true });
      }}
    >
      {pending ? t("signingOut") : t("signOut")}
    </Button>
  );

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-md space-y-4 p-6 outline-none"
    >
      <h1 className="text-xl font-semibold">
        {denied ? t("noSellerTitle") : t("checkFailedTitle")}
      </h1>
      {denied ? (
        <>
          <Alert variant="info">{t("noAccessSeller")}</Alert>
          <Button
            type="button"
            size="lg"
            block
            onClick={() => void navigate({ to: "/onboarding" })}
          >
            {t("createStore")}
          </Button>
          {SUPPORT_CONTACT ? (
            <a href={SUPPORT_CONTACT.href} className={buttonVariants({ size: "lg", block: true })}>
              {t("contactKorza")}
            </a>
          ) : null}
          {signOutButton}
        </>
      ) : (
        <>
          <Alert variant="error">{t("checkFailedBody")}</Alert>
          <Button type="button" size="lg" block onClick={() => router.invalidate()}>
            {t("retry")}
          </Button>
          {signOutButton}
        </>
      )}
    </main>
  );
}
