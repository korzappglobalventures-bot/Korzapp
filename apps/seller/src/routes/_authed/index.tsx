import { maskIndianMobile } from "@korza/shared";
import { Button, buttonVariants } from "@korza/ui";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslations } from "use-intl";
import { signOut } from "../../features/auth/actions";

export const Route = createFileRoute("/_authed/")({ component: Home });

function Home() {
  const { session } = Route.useRouteContext();
  const t = useTranslations("account");
  const to = useTranslations("orders");
  const navigate = useNavigate();
  const [pending, setPending] = useState(false);
  const phone = session.user.phone ?? "";

  async function onSignOut() {
    setPending(true);
    await signOut();
    await navigate({ to: "/login", replace: true });
  }

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-md space-y-4 p-6 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <p>{t("signedInAs", { phone: maskIndianMobile(phone) })}</p>
      <Link to="/orders" className={buttonVariants({ size: "xl", block: true })}>
        {to("seller.openOrders")}
      </Link>
      <Button type="button" variant="outline" block size="lg" loading={pending} onClick={onSignOut}>
        {pending ? t("signingOut") : t("signOut")}
      </Button>
    </main>
  );
}
