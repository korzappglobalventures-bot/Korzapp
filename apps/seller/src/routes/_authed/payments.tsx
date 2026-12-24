import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { PAYMENT_TABS, PaymentsView, type PaymentsTab } from "../../features/finance/payments-view";
import { AgentGate } from "../../features/auth/agent-gate";
import { SellerPage } from "../../features/shell/seller-page";

type PaymentsSearch = { tab?: PaymentsTab };

export const Route = createFileRoute("/_authed/payments")({
  // The selected tab lives in the URL (?tab=cod), so Back and a reload keep it; anything else is the overview.
  validateSearch: (raw: Record<string, unknown>): PaymentsSearch =>
    PAYMENT_TABS.includes(raw["tab"] as PaymentsTab) && raw["tab"] !== "overview"
      ? { tab: raw["tab"] as PaymentsTab }
      : {},
  component: PaymentsPage,
});

// A bottom-nav tab root: no back link.
function PaymentsPage() {
  const t = useTranslations("finance");
  const { tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <SellerPage
      title={t("title")}
      back={null}
      wide
      actions={
        <Link
          to="/earnings"
          className="inline-flex min-h-12 items-center text-sm text-primary underline-offset-4 hover:underline"
        >
          {t("earningsLink")}
        </Link>
      }
    >
      <AgentGate>
        <PaymentsView
          tab={tab ?? "overview"}
          onTabChange={(next) =>
            void navigate({ search: next === "overview" ? {} : { tab: next }, replace: true })
          }
        />
      </AgentGate>
    </SellerPage>
  );
}
