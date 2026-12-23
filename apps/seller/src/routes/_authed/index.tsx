import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { DashboardView } from "../../features/dashboard/dashboard-view";

export const Route = createFileRoute("/_authed/")({ component: Home });

function Home() {
  const { session } = Route.useRouteContext();
  const t = useTranslations("dashboard");
  const phone = session.user.phone ?? "";

  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-md space-y-6 p-4 outline-none md:max-w-[1120px] md:p-6"
    >
      {/* The hero banner carries the greeting now; this heading stays for screen readers only (docs/DESIGN.md a11y: every page needs one h1). */}
      <h1 className="sr-only">{t("title")}</h1>
      <DashboardView phone={phone} />
    </main>
  );
}
