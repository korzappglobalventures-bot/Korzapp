import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { MakerPage } from "../../features/maker/maker-page";
import { AgentGate } from "../../features/auth/agent-gate";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/maker")({ component: MakerRoute });

function MakerRoute() {
  const t = useTranslations("sellerMaker");
  return (
    <SellerPage wide title={t("title")} back={"more"}>
      <AgentGate>
        <MakerPage />
      </AgentGate>
    </SellerPage>
  );
}
