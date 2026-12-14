import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { MakerDetailView } from "../../features/maker-verifications/detail-view";

export const Route = createFileRoute("/_authed/maker-verifications/$id")({
  component: MakerDetailPage,
});

function MakerDetailPage() {
  const t = useTranslations("adminMaker");
  const { id } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("detail.title")}</h1>
      <MakerDetailView id={id} />
    </main>
  );
}
