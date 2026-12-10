import { maskIndianMobile } from "@korza/shared";
import { buttonVariants } from "@korza/ui";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

export const Route = createFileRoute("/_authed/")({ component: Home });

function Home() {
  const { session } = Route.useRouteContext();
  const t = useTranslations("account");
  const to = useTranslations("orders");
  const phone = session.user.phone ?? "";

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
    </main>
  );
}
