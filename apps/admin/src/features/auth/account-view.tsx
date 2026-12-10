import { maskIndianMobile } from "@korza/shared";
import { buttonVariants } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { useSession } from "./session";

// TODO(admin 2FA): admin accounts must additionally enrol and verify TOTP and reach AAL2
// (supabase.auth.mfa) before any admin screen is usable. Phone OTP alone is AAL1. Not built yet.
export function AccountView() {
  const t = useTranslations("account");
  const to = useTranslations("orders");
  const { session } = useSession();
  const maskedPhone = maskIndianMobile(session?.user.phone ?? "");

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-md space-y-4 p-6 outline-none">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p>{t("signedInAs", { phone: maskedPhone })}</p>
      <Link to="/orders" className={buttonVariants()}>
        {to("admin.title")}
      </Link>
    </main>
  );
}
