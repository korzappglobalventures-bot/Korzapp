import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { parseMakerSearch } from "../../features/maker-verifications/filters";
import { MakerQueueView } from "../../features/maker-verifications/queue-view";

export const Route = createFileRoute("/_authed/maker-verifications/")({
  validateSearch: parseMakerSearch,
  component: MakerQueuePage,
});

function MakerQueuePage() {
  const t = useTranslations("adminMaker");
  const search = Route.useSearch();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-6xl space-y-4 p-4 outline-none"
    >
      <div>
        <h1 className="text-xl font-semibold">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro")}</p>
      </div>
      <MakerQueueView search={search} />
    </main>
  );
}
