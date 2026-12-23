import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CourierLabelView } from "../../features/fulfilment/courier-label";
import { SellerBackLink } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/labels/$shipmentId")({ component: LabelPage });

function LabelPage() {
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
          back={{
            to: "/orders/$shipmentId",
            label: t("courier.label.back"),
            params: { shipmentId },
          }}
        />
      </div>
      <CourierLabelView shipmentId={shipmentId} />
    </main>
  );
}
