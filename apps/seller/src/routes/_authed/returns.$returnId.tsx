import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReturnDetailView } from "../../features/returns/returns-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/returns/$returnId")({ component: Page });

function Page() {
  const t = useTranslations("sellerReturns");
  const { returnId } = Route.useParams();
  return (
    <SellerPage wide title={t("detail.title")} back={{ to: "/returns", label: t("detail.back") }}>
      <ReturnDetailView returnId={returnId} />
    </SellerPage>
  );
}
