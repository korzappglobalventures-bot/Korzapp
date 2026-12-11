import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseKycSearch } from "../../features/kyc/filters";
import { KycView } from "../../features/kyc/kyc-view";

export const Route = createFileRoute("/_authed/kyc/")({
  validateSearch: parseKycSearch,
  component: KycPage,
});

function KycPage() {
  const t = useTranslations("onboarding");
  const search = Route.useSearch();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 outline-none"
    >
      <div>
        <h1 className="text-xl font-semibold">{t("kyc.title")}</h1>
        <p className="text-sm text-muted-foreground">{t("kyc.intro")}</p>
      </div>
      <KycView search={search} />
    </main>
  );
}
