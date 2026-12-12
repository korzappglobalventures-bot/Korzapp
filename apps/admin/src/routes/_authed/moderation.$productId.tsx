import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ModerationReview } from "../../features/moderation/review-view";

export const Route = createFileRoute("/_authed/moderation/$productId")({ component: ReviewPage });

function ReviewPage() {
  const t = useTranslations("moderation");
  const { productId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <ModerationReview productId={productId} />
    </main>
  );
}
