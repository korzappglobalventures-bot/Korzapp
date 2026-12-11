import { createFileRoute } from "@tanstack/react-router";
import { useTranslations } from "use-intl";
import { ReviewView } from "../../features/kyc/review-view";

export const Route = createFileRoute("/_authed/kyc/$sellerId")({
  component: ReviewPage,
});

function ReviewPage() {
  const t = useTranslations("onboarding");
  const { sellerId } = Route.useParams();
  return (
    <main
      id="main-content"
      tabIndex={-1}
      className="mx-auto w-full max-w-3xl space-y-4 p-4 outline-none"
    >
      <h1 className="text-xl font-semibold">{t("kyc.title")}</h1>
      <ReviewView sellerId={sellerId} />
    </main>
  );
}
