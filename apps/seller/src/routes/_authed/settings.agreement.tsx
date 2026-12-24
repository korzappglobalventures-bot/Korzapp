import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AgreementPage } from "../../features/store/agreement";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/agreement")({ component: AgreementRoute });

/** The seller agreement, read only (class A 12): the text Korzapp published, or a plain "not published yet". */
function AgreementRoute() {
  const t = useTranslations("store");
  return (
    <SellerPage title={t("agreement.title")} back={"more"}>
      <AgreementPage />
    </SellerPage>
  );
}
