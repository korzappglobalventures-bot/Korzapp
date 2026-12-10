import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { OrderDetail } from "../../features/orders/order-detail";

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
      <Link
        to="/orders"
        className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline"
      >
        {t("seller.back")}
      </Link>
      <OrderDetail shipmentId={shipmentId} />
    </main>
  );
}
