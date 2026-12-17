import { Alert, formatDateTime } from "@korza/ui";
import { useLocale, useTranslations } from "use-intl";
import { useLinkedNotice } from "./hooks";

const STATES = [
  "not_created",
  "creating",
  "awaiting_bank",
  "needs_clarification",
  "under_review",
  "suspended",
  "rejected",
  "failed",
];
const REASONS = [
  "bank_missing",
  "bank_malformed",
  "bank_refused",
  "pan_missing",
  "pan_malformed",
  "pan_not_individual",
  "email_missing",
  "email_conflict",
  "phone_missing",
  "name_missing",
  "address_missing",
  "duplicate_account",
  "provider_needs_info",
  "staff_marked",
];

/**
 * Tells the shop owner when online (prepaid) payments are off for the shop because of its account with the payment partner (RAZORPAY-PLAN S4).
 * Renders nothing while loading, on a failed read, when the Route model is not in force, or when prepaid works: it must never get in the way of Payments.
 * Plain words only; the staff note is shown as written by staff (the database keeps it free of personal numbers).
 */
export function LinkedAccountNotice() {
  const t = useTranslations("finance");
  const locale = useLocale() === "hi" ? "hi" : "en";
  const q = useLinkedNotice();
  const n = q.data;
  if (!n || !n.applies || n.prepaid_available) return null;
  const cooling = n.state === "activated" && n.cooling_until !== null;
  const state = cooling ? "cooling" : STATES.includes(n.state) ? n.state : "other";
  const reason = n.reason && REASONS.includes(n.reason) ? n.reason : null;
  return (
    <Alert variant="info">
      <p className="font-medium">{t("linked.title")}</p>
      <p>{t(`linked.state.${state}` as never)}</p>
      {cooling && n.cooling_until ? (
        <p>{t("linked.coolingUntil", { when: formatDateTime(n.cooling_until, locale) })}</p>
      ) : null}
      {reason ? <p>{t(`linked.reason.${reason}` as never)}</p> : null}
      {n.requirements.length > 0 ? (
        <p>{t("linked.requirements", { count: n.requirements.length })}</p>
      ) : null}
      {n.note ? (
        <p className="break-words">
          {t("linked.note")} {n.note}
        </p>
      ) : null}
      <p>{t("linked.codOk")}</p>
    </Alert>
  );
}
