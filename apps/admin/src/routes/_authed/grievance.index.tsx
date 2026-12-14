import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { GrievanceQueue } from "../../features/grievance/grievance-queue";

export const Route = createFileRoute("/_authed/grievance/")({ component: Page });

function Page() {
  const t = useTranslations("adminGrievance");

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <div>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>
      <GrievanceQueue />
    </main>
  );
}
