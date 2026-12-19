import { createFileRoute, Link } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { CourierLabelView } from "../../features/fulfilment/courier-label";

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
      <Link
        to="/orders/$shipmentId"
        params={{ shipmentId }}
        className="inline-flex min-h-12 items-center text-primary underline-offset-4 hover:underline print:hidden"
      >
        {t("courier.label.back")}
      </Link>
      <CourierLabelView shipmentId={shipmentId} />
    </main>
  );
}
