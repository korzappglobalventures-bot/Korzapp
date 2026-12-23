import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReturnsListView } from "../../features/returns/returns-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/returns/")({ component: Page });

function Page() {
  const t = useTranslations("sellerReturns");
  return (
    <SellerPage title={t("title")} back={"more"}>
      <ReturnsListView />
    </SellerPage>
  );
}
