import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DeliveryExceptionsView } from "../../features/delivery-exceptions/delivery-exceptions-view";
import { CourierDesk } from "../../features/delivery-exceptions/courier-desk";
import { RiderDesk } from "../../features/delivery-exceptions/rider-desk";
import { parseDeliveryExceptionsSearch } from "../../features/delivery-exceptions/filters";

export const Route = createFileRoute("/_authed/delivery-exceptions/")({
  validateSearch: parseDeliveryExceptionsSearch,
  component: DeliveryExceptionsPage,
});

function DeliveryExceptionsPage() {
  const t = useTranslations("adminDeliveryExceptions");
  const search = Route.useSearch();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 outline-none"
    >
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>
      <DeliveryExceptionsView search={search} />
      <CourierDesk />
      <RiderDesk />
    </main>
  );
}
