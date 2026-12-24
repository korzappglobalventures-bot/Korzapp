import { createFileRoute } from "@tanstack/react-router";
import { ModerationReview } from "../../features/moderation/review-view";

export const Route = createFileRoute("/_authed/moderation/$productId")({ component: ReviewPage });

/** The review draws its own page frame: its h1 is the product's name once loaded. */
function ReviewPage() {
  const { productId } = Route.useParams();
  return <ModerationReview productId={productId} />;
}
