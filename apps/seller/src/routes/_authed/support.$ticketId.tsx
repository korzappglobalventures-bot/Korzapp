import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { SupportThreadView } from "../../features/support/support-view";

export const Route = createFileRoute("/_authed/support/$ticketId")({ component: Page });

function Page() {
  const t = useTranslations("sellerSupport");
  const { ticketId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <SupportThreadView ticketId={ticketId} />
    </main>
  );
}
