import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { AgentGate } from "../../features/auth/agent-gate";
import { PerformanceView } from "../../features/performance/performance-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/performance")({ component: PerformancePage });

function PerformancePage() {
  const t = useTranslations("wave3Seller");
  return (
    <SellerPage
      title={t("performance.title")}
      back={"more"}
      wide
      description={t("performance.subtitle")}
    >
      <AgentGate>
        <PerformanceView />
      </AgentGate>
    </SellerPage>
  );
}
