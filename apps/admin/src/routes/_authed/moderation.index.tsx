import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { QueueView } from "../../features/moderation/queue-view";

export const Route = createFileRoute("/_authed/moderation/")({ component: ModerationPage });

function ModerationPage() {
  const t = useTranslations("moderation");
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
      <QueueView />
    </main>
  );
}
