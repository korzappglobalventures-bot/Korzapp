import { createFileRoute } from "@tanstack/react-router";
import { TicketView } from "../../features/support/ticket-view";

export const Route = createFileRoute("/_authed/support/$ticketId")({ component: Page });

/** The ticket is its own page: its number and subject are the h1 (TicketView renders the page frame). */
function Page() {
  const { ticketId } = Route.useParams();
  return <TicketView ticketId={ticketId} />;
}
