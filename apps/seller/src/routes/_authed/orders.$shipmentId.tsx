import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { OrderDetail } from "../../features/orders/order-detail";
import { SellerBackLink } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/orders/$shipmentId")({ component: OrderPage });

function OrderPage() {
  const t = useTranslations("orders");
  const { shipmentId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <div data-print="hide">
        <SellerBackLink back={{ to: "/orders", label: t("seller.back") }} />
      </div>
      <OrderDetail shipmentId={shipmentId} />
    </main>
  );
}
