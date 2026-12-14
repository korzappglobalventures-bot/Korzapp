import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { GrievanceDetail } from "../../features/grievance/grievance-detail";

export const Route = createFileRoute("/_authed/grievance/$grievanceId")({ component: Page });

function Page() {
  const t = useTranslations("adminGrievance");
  const { grievanceId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <GrievanceDetail grievanceId={grievanceId} />
    </main>
  );
}
