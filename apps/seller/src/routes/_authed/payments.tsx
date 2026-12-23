import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { PaymentsView } from "../../features/finance/payments-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/payments")({ component: PaymentsPage });

function PaymentsPage() {
  const t = useTranslations("finance");
  return (
    <SellerPage title={t("title")} back={null}>
      <PaymentsView />
    </SellerPage>
  );
}
