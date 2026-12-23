// Real route table: docs/ARCHITECTURE.md section 2.1 (dashboard, customers, sellers, catalog, ...).
// Built out starting at M1 (docs/PHASES.md).
import { createRootRoute, Outlet } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

function Root() {
  const t = useTranslations("common");
  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:inline-flex focus:min-h-[max(2.75rem,var(--target-min,0px))] focus:items-center focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-foreground focus:ring-2 focus:ring-ring"
      >
        {t("skipToContent")}
      </a>
      <Outlet />
    </>
  );
}

export const Route = createRootRoute({ component: Root });
