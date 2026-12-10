import { Button, type ButtonProps } from "@korza/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { signOut } from "./actions";

/** Sign-out for the header. `sm` is the admin density (docs/DESIGN.md section 2.4). */
export function SignOutButton({
  size = "sm",
  block,
}: {
  size?: ButtonProps["size"];
  block?: boolean;
}) {
  const t = useTranslations("account");
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);

  return (
    <Button
      type="button"
      variant="outline"
      size={size}
      block={block}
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
