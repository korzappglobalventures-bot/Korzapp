import { Button } from "@korza/ui";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { signOut } from "./actions";

// Shown inside the authed layout when the signed-in user may not use the seller app ("denied") or
// the check itself failed ("error"). Content routes are not rendered in either case.
export function NoAccess({ reason }: { reason: "denied" | "error" }) {
  const t = useTranslations("account");
  const navigate = useNavigate();
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const denied = reason === "denied";

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-md space-y-4 p-6 outline-none"
    >
      <h1 className="text-xl font-semibold">
        {denied ? t("noAccessTitle") : t("checkFailedTitle")}
      </h1>
      <p>{denied ? t("noAccessSeller") : t("checkFailedBody")}</p>
      {!denied && (
        <Button type="button" onClick={() => router.invalidate()}>
          {t("retry")}
        </Button>
      )}
      <Button
        type="button"
        variant="outline"
        loading={pending}
        onClick={async () => {
          setPending(true);
          await signOut();
          await navigate({ to: "/login", replace: true });
        }}
      >
        {pending ? t("signingOut") : t("signOut")}
      </Button>
    </main>
  );
}
