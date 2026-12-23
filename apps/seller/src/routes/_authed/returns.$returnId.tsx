import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReturnDetailView } from "../../features/returns/returns-view";

export const Route = createFileRoute("/_authed/returns/$returnId")({ component: Page });

function Page() {
  const t = useTranslations("sellerReturns");
  const { returnId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-5xl space-y-4 p-4 outline-none md:p-6"
    >
      <h1 className="text-2xl font-semibold">{t("detail.title")}</h1>
      <ReturnDetailView returnId={returnId} />
    </main>
  );
}
