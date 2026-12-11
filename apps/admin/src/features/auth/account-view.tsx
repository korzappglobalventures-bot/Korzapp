import { maskIndianMobile } from "@korza/shared";
import { buttonVariants } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { useSession } from "./session";

export function AccountView() {
  const t = useTranslations("account");
  const to = useTranslations("orders");
  const k = useTranslations("onboarding");
  const m = useTranslations("moderation");
  const { session } = useSession();
  const maskedPhone = maskIndianMobile(session?.user.phone ?? "");

  return (
    <main id="main-content" tabIndex={-1} className="mx-auto max-w-md space-y-4 p-6 outline-none">
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p>{t("signedInAs", { phone: maskedPhone })}</p>
      <Link to="/orders" className={buttonVariants()}>
        {to("admin.title")}
      </Link>
      <Link to="/kyc" className={buttonVariants({ variant: "outline" })}>
        {k("kyc.title")}
      </Link>
      <Link to="/moderation" className={buttonVariants({ variant: "outline" })}>
        {m("title")}
      </Link>
    </main>
  );
}
