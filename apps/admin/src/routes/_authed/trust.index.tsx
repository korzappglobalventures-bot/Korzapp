import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseTrustSearch } from "../../features/trust/filters";
import { TrustView } from "../../features/trust/trust-view";

export const Route = createFileRoute("/_authed/trust/")({
  validateSearch: parseTrustSearch,
  component: TrustPage,
});

function TrustPage() {
  const t = useTranslations("adminTrust");
  const search = Route.useSearch();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 outline-none"
    >
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>
      <TrustView search={search} />
    </main>
  );
}
