import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { EarningsView } from "../../features/earnings/earnings-view";
import { AgentGate } from "../../features/auth/agent-gate";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/earnings")({ component: EarningsPage });

function EarningsPage() {
  const t = useTranslations("earnings");
  return (
    <SellerPage
      title={t("title")}
      back={"more"}
      wide
      actions={
        <Link
          to="/payments"
          className="hidden min-h-11 items-center rounded-md border border-border px-3 py-1.5 text-sm font-medium text-muted-foreground hover:bg-accent hover:text-accent-foreground sm:inline-flex"
        >
          {t("paymentsLink")}
        </Link>
      }
    >
      <AgentGate>
        <EarningsView />
      </AgentGate>
    </SellerPage>
  );
}
