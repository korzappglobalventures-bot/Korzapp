// Real route table: docs/ARCHITECTURE.md section 2.1 (dashboard, orders, delivery, catalog, ...).
// Built out starting at M1 (docs/PHASES.md).
import { createRootRoute, Outlet } from "@tanstack/react-router";
import { useTranslations } from "use-intl";

function RootLayout() {
  const t = useTranslations("common");
  return (
    <>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-foreground"
      >
        {t("skipToContent")}
      </a>
      <Outlet />
    </>
  );
}

export const Route = createRootRoute({ component: RootLayout });
