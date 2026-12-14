import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReviewsView } from "../../features/reviews/reviews-view";

export const Route = createFileRoute("/_authed/reviews")({ component: Page });

function Page() {
  const t = useTranslations("sellerReviews");
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-2xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("title")}</h1>
      <ReviewsView />
    </main>
  );
}
