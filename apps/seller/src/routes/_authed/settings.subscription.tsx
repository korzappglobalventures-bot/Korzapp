import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AgentGate } from "../../features/auth/agent-gate";
import { SubscriptionPage } from "../../features/subscription/subscription-page";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/subscription")({
  component: SubscriptionRoute,
});

function SubscriptionRoute() {
  const t = useTranslations("sellerSubscription");
  return (
    <SellerPage wide title={t("title")} back={"more"}>
      <AgentGate>
        <SubscriptionPage />
      </AgentGate>
    </SellerPage>
  );
}
