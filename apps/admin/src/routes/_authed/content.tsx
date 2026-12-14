import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ContentView } from "../../features/content/content-view";

export const Route = createFileRoute("/_authed/content")({
  component: ContentPage,
});

function ContentPage() {
  const t = useTranslations("adminContent");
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
      <ContentView />
    </main>
  );
}
