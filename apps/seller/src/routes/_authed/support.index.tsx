import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { SupportListView } from "../../features/support/support-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/support/")({ component: Page });

function Page() {
  const t = useTranslations("sellerSupport");
  return (
    <SellerPage title={t("title")} back={"more"}>
      <SupportListView />
    </SellerPage>
  );
}
