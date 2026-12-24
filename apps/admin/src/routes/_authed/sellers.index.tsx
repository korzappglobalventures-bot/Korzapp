import { buttonVariants } from "@korza/ui";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseSellersSearch } from "../../features/sellers/filters";
import { SellersView } from "../../features/sellers/sellers-view";
import { AdminPage } from "../../features/shell/admin-page";
import { useRememberListSearch } from "../../features/shell/list-return";
import { usePermissions } from "../../features/shell/use-nav-access";

export const Route = createFileRoute("/_authed/sellers/")({
  validateSearch: parseSellersSearch,
  component: SellersPage,
});

function SellersPage() {
  const t = useTranslations("adminSellers");
  const search = Route.useSearch();
  useRememberListSearch("/sellers");
  const perms = usePermissions(["sellers.onboard_assisted"]);
  // A field agent (or anyone with assisted onboarding) starts a new seller from here too (class A 15).
  const add =
    perms.ready && perms.has("sellers.onboard_assisted") ? (
      <Link to="/sellers/new" className={buttonVariants({ variant: "outline" })}>
        {t("assisted.title")}
      </Link>
    ) : undefined;
  return (
    <AdminPage title={t("title")} description={t("intro")} actions={add}>
      <SellersView search={search} />
    </AdminPage>
  );
}
