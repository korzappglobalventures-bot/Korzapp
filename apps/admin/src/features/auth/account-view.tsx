import { maskIndianMobile } from "@korza/shared";
import { Button, buttonVariants } from "@korza/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { signOut } from "./actions";
import { useSession } from "./session";

// TODO(admin 2FA): admin accounts must additionally enrol and verify TOTP and reach AAL2
// (supabase.auth.mfa) before any admin screen is usable. Phone OTP alone is AAL1. Not built yet.
export function AccountView() {
  const t = useTranslations("account");
  const to = useTranslations("orders");
  const navigate = useNavigate();
  const { session } = useSession();
  const [pending, setPending] = useState(false);
  const maskedPhone = maskIndianMobile(session?.user.phone ?? "");

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-md space-y-4 p-6 outline-none">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p>{t("signedInAs", { phone: maskedPhone })}</p>
      <Link to="/orders" className={buttonVariants()}>
        {to("admin.title")}
      </Link>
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
