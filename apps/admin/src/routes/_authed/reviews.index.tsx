import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReviewsView } from "../../features/reviews/reviews-view";
import { AdminPage } from "../../features/shell/admin-page";

export const Route = createFileRoute("/_authed/reviews/")({ component: Page });

function Page() {
  const t = useTranslations("adminReviews");
  return (
    <AdminPage title={t("title")} description={t("intro")}>
      <ReviewsView />
    </AdminPage>
  );
}
