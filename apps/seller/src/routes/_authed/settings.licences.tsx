import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AgentGate } from "../../features/auth/agent-gate";
import { LicencesPage } from "../../features/licences/licences-page";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/licences")({ component: LicencesRoute });

function LicencesRoute() {
  const t = useTranslations("wave3AdminCatalog");
  return (
    <SellerPage wide title={t("sellerLicences.title")} back={"more"}>
      <AgentGate>
        <LicencesPage />
      </AgentGate>
    </SellerPage>
  );
}
