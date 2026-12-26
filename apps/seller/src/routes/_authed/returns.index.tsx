import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReturnsListView } from "../../features/returns/returns-view";
import { RETURN_GROUPS, type ReturnGroup } from "../../features/returns/schema";
import { SellerPage } from "../../features/shell/seller-page";

type ReturnsSearch = { group?: Exclude<ReturnGroup, "needs_answer"> };

export const Route = createFileRoute("/_authed/returns/")({
  // The chosen group is in the URL: opening a return and going Back lands on the same group.
  validateSearch: (search: Record<string, unknown>): ReturnsSearch => {
    const g = RETURN_GROUPS.find((x) => x === search.group);
    return g && g !== "needs_answer" ? { group: g } : {};
  },
  component: Page,
});

function Page() {
  const t = useTranslations("sellerReturns");
  const { group = "needs_answer" } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SellerPage title={t("title")} back={"more"} wide description={t("subtitle")}>
      <ReturnsListView
        group={group}
        onGroupChange={(g) =>
          void navigate({ search: g === "needs_answer" ? {} : { group: g }, replace: true })
        }
      />
    </SellerPage>
  );
}
