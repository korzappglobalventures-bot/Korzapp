import { buttonVariants, EmptyState } from "@korza/ui";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslations } from "use-intl";
import { useAgentOnly } from "./seller-role";

/**
 * Wraps a screen a delivery agent cannot use (payments, earnings, store and delivery settings, reviews...). The server
 * already refuses an agent there (0089, 0093); typed into the address bar, such a screen used to end in a generic
 * "could not load". An agent now gets the same note as on More, with a way to their deliveries (class A 14).
 * Renders nothing until the access answer is in, so no refused read starts; a failed answer shows the screen (the
 * server still decides).
 */
export function AgentGate({ children }: { children: ReactNode }) {
  const t = useTranslations("store");
  const { agentOnly, ready } = useAgentOnly();
  if (!ready) return null;
  if (!agentOnly) return <>{children}</>;
  return (
    <EmptyState
      title={t("agent.hiddenTitle")}
      hint={t("more.agentNote")}
      action={
        <Link to="/orders" className={buttonVariants({ size: "lg" })}>
          {t("agent.toOrders")}
        </Link>
      }
      secondaryAction={
        <Link to="/more" className={buttonVariants({ variant: "outline", size: "lg" })}>
          {t("agent.toMore")}
        </Link>
      }
    />
  );
}
