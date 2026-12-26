import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { SupportListView, type TicketPrefill } from "../../features/support/support-view";
import { SellerPage } from "../../features/shell/seller-page";

type SupportSearch = { new?: true; category?: string; subject?: string; body?: string };

const text = (v: unknown, max: number) =>
  typeof v === "string" && v.trim() !== "" ? v.slice(0, max) : undefined;

export const Route = createFileRoute("/_authed/support/")({
  // ?new=1 opens the "Raise a ticket" form, optionally filled in by another screen (the statement's "Question this
  // line"). The words are only a starting point the seller can edit; the server checks the ticket as usual.
  validateSearch: (raw: Record<string, unknown>): SupportSearch => {
    if (raw["new"] !== 1 && raw["new"] !== "1" && raw["new"] !== true) return {};
    const out: SupportSearch = { new: true };
    const category = text(raw["category"], 40);
    const subject = text(raw["subject"], 200);
    const body = text(raw["body"], 2000);
    if (category) out.category = category;
    if (subject) out.subject = subject;
    if (body) out.body = body;
    return out;
  },
  component: Page,
});

function Page() {
  const t = useTranslations("sellerSupport");
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const prefill: TicketPrefill | undefined = search.new
    ? {
        ...(search.category ? { category: search.category } : {}),
        ...(search.subject ? { subject: search.subject } : {}),
        ...(search.body ? { body: search.body } : {}),
      }
    : undefined;
  return (
    <SellerPage title={t("title")} back={"more"}>
      <SupportListView
        prefill={prefill}
        onPrefillUsed={() => void navigate({ search: {}, replace: true })}
      />
    </SellerPage>
  );
}
