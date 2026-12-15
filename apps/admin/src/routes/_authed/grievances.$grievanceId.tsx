import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { GrievanceDetailView } from "../../features/grievances/grievance-detail-view";

export const Route = createFileRoute("/_authed/grievances/$grievanceId")({
  component: GrievanceDetailPage,
});

function GrievanceDetailPage() {
  const { grievanceId } = Route.useParams();
  const navigate = useNavigate();
  const t = useTranslations("adminGrievances");
  // The sheet is modal and its page behind it is the (not drawn) list: keep a main landmark and the page's one h1 in
  // the document so a deep link has both. The sheet itself is the visible content.
  return (
    <>
      <main id="main-content" tabIndex={-1} className="outline-none">
        <h1 className="sr-only">{t("title")}</h1>
      </main>
      <GrievanceDetailView
        grievanceId={grievanceId}
        onClose={() => void navigate({ to: "/grievances" })}
      />
    </>
  );
}
