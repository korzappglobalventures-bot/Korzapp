import { Button } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { signOut } from "./actions";

/** Sign-out for the header. `sm` is the admin density (docs/DESIGN.md section 2.4). */
export function SignOutButton() {
  const t = useTranslations("account");
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);

  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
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
}
