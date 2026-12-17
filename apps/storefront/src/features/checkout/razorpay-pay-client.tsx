"use client";

import type { Locale } from "@korza/i18n";
import { formatPaise } from "@korza/shared";
import { Alert, Button, Card } from "@korza/ui";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { errorMessageKey } from "../cart/errors";
import { localePath } from "../catalog/paths";
import {
  buildCheckoutOptions,
  checkoutTimeoutSeconds,
  CHECKOUT_JS_URL,
  prefersRedirectMode,
  viewForServerState,
  type CheckoutResult,
  type PayView,
} from "./razorpay-flow";
import { confirmRazorpayPayment, readPaymentState, startRazorpayPayment } from "./razorpay-actions";

type RazorpayCtor = new (o: unknown) => {
  open(): void;
  on(ev: string, cb: (r: unknown) => void): void;
};
declare global {
  interface Window {
    Razorpay?: RazorpayCtor;
  }
}

const POLL_MS = 4000;
const POLL_MAX = 30;

function loadCheckoutScript(): Promise<boolean> {
  if (typeof window === "undefined") return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = CHECKOUT_JS_URL;
    s.async = true;
    s.onload = () => resolve(Boolean(window.Razorpay));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}

/** What the customer sees for each state. Presentational and server-renderable, so it is unit tested without a browser. */
export function PayStateView({
  view,
  code,
  locale,
  orderId,
  orderNo,
  amountPaise,
  onPay,
  busy,
}: {
  view: PayView;
  code: string | null;
  locale: Locale;
  orderId: string;
  orderNo: string;
  amountPaise: number;
  onPay: () => void;
  busy: boolean;
}) {
  const t = useTranslations("checkout");
  const amount = formatPaise(amountPaise, locale);
  const orderHref = localePath(locale, `/orders/${orderId}`);
  const canPay = view === "idle" || view === "failed" || view === "dismissed" || view === "error";
  return (
    <div className="flex flex-col gap-4">
      <Card className="flex flex-col gap-1 p-4">
        <p className="text-sm text-muted-foreground">{t("pay.orderNo", { orderNo })}</p>
        <p className="text-sm text-muted-foreground">{t("pay.amountLabel")}</p>
        <p className="text-2xl font-bold tabular-nums">{amount}</p>
      </Card>

      <div aria-live="polite" role="status" className="flex flex-col gap-2">
        {view === "starting" || view === "verifying" ? (
          <Alert variant="info">
            {t(view === "starting" ? "pay.rzp.starting" : "pay.rzp.verifying")}
          </Alert>
        ) : null}
        {view === "open" ? <Alert variant="info">{t("pay.rzp.open")}</Alert> : null}
        {view === "pending" ? (
          <Alert variant="info">
            <p className="font-medium">{t("pay.rzp.pendingHeading")}</p>
            <p>{t("pay.rzp.pendingHint")}</p>
          </Alert>
        ) : null}
        {view === "dismissed" ? <Alert variant="info">{t("pay.rzp.dismissed")}</Alert> : null}
        {view === "failed" ? (
          <Alert variant="error">
            <p className="font-medium">{t("pay.rzp.failedHeading")}</p>
            <p>{t("pay.rzp.failedHint")}</p>
          </Alert>
        ) : null}
        {view === "error" ? (
          <Alert variant="error">{t(errorMessageKey(code ?? "generic"))}</Alert>
        ) : null}
        {view === "unavailable" ? <Alert variant="error">{t("pay.rzp.unavailable")}</Alert> : null}
        {view === "expired" ? (
          <Alert variant="error">
            <p className="font-medium">{t("pay.rzp.expiredHeading")}</p>
            <p>{t("pay.rzp.expiredHint")}</p>
          </Alert>
        ) : null}
        {view === "late" ? (
          <Alert variant="info">
            <p className="font-medium">{t("pay.rzp.lateHeading")}</p>
            <p>{t("pay.rzp.lateHint")}</p>
          </Alert>
        ) : null}
        {view === "paid" ? (
          <Alert variant="success">
            <p className="font-medium">{t("pay.rzp.paidHeading")}</p>
          </Alert>
        ) : null}
      </div>

      {canPay ? (
        <Button type="button" size="lg" block loading={busy} onClick={onPay}>
          {t("pay.rzp.payButton", { amount })}
        </Button>
      ) : null}
      <p className="text-sm text-muted-foreground">{t("pay.rzp.secureNote")}</p>
      <p className="text-sm text-muted-foreground">{t("pay.holdNote")}</p>
      <Link
        href={orderHref}
        className="inline-flex min-h-11 items-center underline underline-offset-4"
      >
        {t("pay.viewOrder")}
      </Link>
    </div>
  );
}

/**
 * The Razorpay pay page. Flow: Pay -> server creates (or reuses) OUR Razorpay order -> checkout.js opens (loaded only here) -> on success the
 * handler asks the server to confirm (fast path) -> we poll get_payment_state until the webhook or the fast path settles it. A screen that says
 * "paid" only ever shows after the DATABASE says paid; the handler result alone never changes the order.
 */
export function RazorpayPayClient({
  locale,
  orderId,
  orderNo,
  amountPaise,
  shopName,
  initialView,
  marginSeconds,
  checkoutConfigId,
  returned,
}: {
  locale: Locale;
  orderId: string;
  orderNo: string;
  amountPaise: number;
  shopName: string;
  initialView: PayView;
  marginSeconds: number;
  checkoutConfigId: string | null;
  /** Redirect-mode return: the three fields from the callback, or "failed". */
  returned: CheckoutResult | "failed" | null;
}) {
  const t = useTranslations("checkout");
  const [view, setView] = useState<PayView>(returned === "failed" ? "failed" : initialView);
  const [code, setCode] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const polls = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finished = useRef(false);
  const pollRef = useRef<() => Promise<void>>(async () => {});

  const poll = useCallback(async () => {
    const s = await readPaymentState(orderId);
    if (!s.ok) {
      setView("error");
      setCode(s.code);
      return;
    }
    const v = viewForServerState(s.state);
    if (v === "paid") {
      finished.current = true;
      setView("paid");
      window.location.assign(`${localePath(locale, `/orders/${orderId}`)}?paid=1`);
      return;
    }
    if (v === "late" || v === "expired" || v === "unavailable") {
      finished.current = true;
      setView(v);
      return;
    }
    polls.current += 1;
    if (polls.current >= POLL_MAX) {
      setView("pending");
      return;
    }
    setView("pending");
    timer.current = setTimeout(() => void pollRef.current(), POLL_MS);
  }, [orderId, locale]);
  useEffect(() => {
    pollRef.current = poll;
  }, [poll]);

  const confirm = useCallback(
    async (r: CheckoutResult) => {
      setView("verifying");
      const c = await confirmRazorpayPayment(orderId, r);
      if (!c.ok) {
        // The webhook may still settle it; show the code but keep polling once.
        setCode(c.code);
      }
      void poll();
    },
    [orderId, poll],
  );

  useEffect(() => {
    // Redirect-mode return, or a refresh while a payment may be in flight.
    if (returned && returned !== "failed") {
      const r = returned;
      void Promise.resolve().then(() => confirm(r));
    }
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on arrival
  }, []);

  const pay = useCallback(async () => {
    if (busy || finished.current) return;
    setBusy(true);
    setView("starting");
    setCode(null);
    const started = await startRazorpayPayment(orderId);
    if (!started.ok) {
      setBusy(false);
      setView("error");
      setCode(started.code);
      return;
    }
    const timeout = checkoutTimeoutSeconds(started.secondsLeft, marginSeconds);
    if (timeout === null) {
      setBusy(false);
      setView("expired");
      return;
    }
    const loaded = await loadCheckoutScript();
    const Ctor = window.Razorpay;
    if (!loaded || !Ctor) {
      setBusy(false);
      setView("error");
      setCode("network");
      return;
    }
    const standalone =
      typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches;
    const redirect = prefersRedirectMode(navigator.userAgent, standalone);
    const options = buildCheckoutOptions({
      keyId: started.keyId,
      razorpayOrderId: started.razorpayOrderId,
      timeout,
      locale,
      shopName,
      description: t("pay.rzp.description", { orderNo }),
      onSuccess: (r) => void confirm(r),
      onDismiss: () => {
        setBusy(false);
        setView("dismissed");
      },
      ...(redirect
        ? {
            redirectUrl: `${window.location.origin}/razorpay-callback/${orderId}${locale === "hi" ? "?l=hi" : ""}`,
          }
        : {}),
      ...(checkoutConfigId ? { checkoutConfigId } : {}),
    });
    const rzp = new Ctor(options);
    rzp.on("payment.failed", () => {
      setBusy(false);
      setView("failed");
    });
    setView("open");
    rzp.open();
  }, [busy, orderId, marginSeconds, locale, shopName, t, orderNo, confirm, checkoutConfigId]);

  return (
    <PayStateView
      view={view}
      code={code}
      locale={locale}
      orderId={orderId}
      orderNo={orderNo}
      amountPaise={amountPaise}
      onPay={() => void pay()}
      busy={busy}
    />
  );
}
