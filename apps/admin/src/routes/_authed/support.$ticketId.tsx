import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { TicketView } from "../../features/support/ticket-view";

export const Route = createFileRoute("/_authed/support/$ticketId")({ component: Page });

function Page() {
  const t = useTranslations("adminSupport");
  const { ticketId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <div>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>
      <TicketView ticketId={ticketId} />
    </main>
  );
}
