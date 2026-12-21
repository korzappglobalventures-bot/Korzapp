import { Button, LogOut } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { signOut } from "./actions";

/** Sign-out for the header: a quiet icon button (text from 640 px), still 48 px (lg), the seller touch-target size. */
export function SignOutButton() {
  const t = useTranslations("account");
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);

  return (
    <Button
      type="button"
      variant="ghost"
      size="lg"
      className="px-3"
      loading={pending}
      onClick={async () => {
        setPending(true);
        await signOut();
        await navigate({ to: "/login", replace: true });
      }}
    >
      {pending ? null : <LogOut aria-hidden="true" className="size-5" />}
      {/* The words stay the accessible name on a phone, where only the icon shows. */}
      <span className="sr-only sm:not-sr-only">{pending ? t("signingOut") : t("signOut")}</span>
    </Button>
  );
}
