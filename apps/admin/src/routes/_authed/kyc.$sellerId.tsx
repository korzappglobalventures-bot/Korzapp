import { createFileRoute } from "@tanstack/react-router";
import { ReviewView } from "../../features/kyc/review-view";

export const Route = createFileRoute("/_authed/kyc/$sellerId")({
  component: ReviewPage,
});

/** The review draws its own page frame: its h1 is the store's name once the application has loaded. */
function ReviewPage() {
  const { sellerId } = Route.useParams();
  return <ReviewView sellerId={sellerId} />;
}
