import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { InvoiceView } from "../../features/fulfilment/invoice-view";
import { SellerBackLink } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/invoices/$shipmentId")({ component: InvoicePage });

function InvoicePage() {
  const t = useTranslations("fulfilment");
  const { shipmentId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <div data-print="hide">
        <SellerBackLink
          back={{ to: "/orders/$shipmentId", label: t("invoice.back"), params: { shipmentId } }}
        />
      </div>
      <InvoiceView shipmentId={shipmentId} />
    </main>
  );
}
