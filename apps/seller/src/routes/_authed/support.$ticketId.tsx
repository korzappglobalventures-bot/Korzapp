import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { SupportThreadView } from "../../features/support/support-view";
import { SellerPage } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/support/$ticketId")({ component: Page });

function Page() {
  const t = useTranslations("sellerSupport");
  const { ticketId } = Route.useParams();
  return (
    <SellerPage title={t("title")} back={{ to: "/support", label: t("thread.back") }}>
      <SupportThreadView ticketId={ticketId} />
    </SellerPage>
  );
}
