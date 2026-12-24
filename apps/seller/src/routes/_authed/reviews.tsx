import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReviewsView } from "../../features/reviews/reviews-view";
import { AgentGate } from "../../features/auth/agent-gate";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/reviews")({ component: Page });

function Page() {
  const t = useTranslations("sellerReviews");
  return (
    <SellerPage title={t("title")} back={"more"}>
      <AgentGate>
        <ReviewsView />
      </AgentGate>
    </SellerPage>
  );
}
