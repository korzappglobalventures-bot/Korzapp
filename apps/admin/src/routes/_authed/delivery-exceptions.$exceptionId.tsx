import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { ExceptionDetailView } from "../../features/delivery-exceptions/exception-detail-view";

export const Route = createFileRoute("/_authed/delivery-exceptions/$exceptionId")({
  component: ExceptionDetailPage,
});

function ExceptionDetailPage() {
  const { exceptionId } = Route.useParams();
  const navigate = useNavigate();
  return (
    <ExceptionDetailView
      exceptionId={exceptionId}
      onClose={() => void navigate({ to: "/delivery-exceptions" })}
    />
  );
}
