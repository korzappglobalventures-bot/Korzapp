import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DropView } from "../../features/deliveries/drop-view";
import { OutdoorFrame } from "../../features/deliveries/outdoor-frame";
import { SellerBackLink } from "../../features/shell/seller-page";

export const Route = createFileRoute("/_authed/deliveries/$shipmentId")({ component: DropPage });

function DropPage() {
  const t = useTranslations("fulfilment");
  const { shipmentId } = Route.useParams();
  return (
    <OutdoorFrame>
      <SellerBackLink back={{ to: "/deliveries", label: t("mode.backToList") }} />
      <DropView shipmentId={shipmentId} />
    </OutdoorFrame>
  );
}
