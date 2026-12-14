import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { CategoryWaveDetailView } from "../../features/catalog-waves/category-wave-detail-view";

export const Route = createFileRoute("/_authed/catalog-waves/$categoryId")({
  component: CategoryWaveDetailPage,
});

function CategoryWaveDetailPage() {
  const { categoryId } = Route.useParams();
  const navigate = useNavigate();
  return (
    <CategoryWaveDetailView
      categoryId={categoryId}
      onClose={() => void navigate({ to: "/catalog-waves" })}
    />
  );
}
