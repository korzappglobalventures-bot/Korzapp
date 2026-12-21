import { maskIndianMobile } from "@korza/shared";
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
      className="mx-auto w-full max-w-md space-y-4 p-4 outline-none md:max-w-5xl md:p-6"
    >
      <div>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("greeting", { phone: maskIndianMobile(phone) })}
        </p>
      </div>
      <DashboardView />
    </main>
  );
}
