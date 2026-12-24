import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DeliverySettingsPage } from "../../features/delivery/delivery-form";
import { AgentGate } from "../../features/auth/agent-gate";
import { HolidayCard } from "../../features/holiday/holiday-card";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/settings/delivery")({ component: DeliveryPage });

function DeliveryPage() {
  const t = useTranslations("delivery");
  return (
    <SellerPage wide title={t("title")} back={"more"}>
      <AgentGate>
        <div className="space-y-4">
          <DeliverySettingsPage />
          <HolidayCard />
        </div>
      </AgentGate>
    </SellerPage>
  );
}
