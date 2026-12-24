import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { StorePage } from "../../features/store/store-page";
import { AgentGate } from "../../features/auth/agent-gate";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/store")({ component: StoreRoute });

function StoreRoute() {
  const t = useTranslations("store");
  return (
    <SellerPage wide title={t("title")} back={"more"}>
      <AgentGate>
        <StorePage />
      </AgentGate>
    </SellerPage>
  );
}
