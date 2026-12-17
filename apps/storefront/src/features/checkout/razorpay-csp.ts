// Content-Security-Policy for /pay/{order} only, sent REPORT-ONLY (never enforced) until it has been tried against a real Checkout in test mode.
// The storefront has no other CSP today. Origins below come from Razorpay's public Checkout documentation; they are [UNVERIFIED] until the
// first live test-mode run shows a clean report. Adding a CSP elsewhere is not part of this change.
export const RAZORPAY_CSP_ORIGINS = {
  script: ["https://checkout.razorpay.com"],
  // Checkout renders in an iframe from the api origin and may load images and fonts from the CDN. [UNVERIFIED]
  frame: ["https://api.razorpay.com", "https://checkout.razorpay.com"],
  connect: [
    "https://lumberjack.razorpay.com",
    "https://api.razorpay.com",
    "https://checkout.razorpay.com",
  ],
  img: ["https://cdn.razorpay.com", "https://checkout.razorpay.com"],
} as const;

export function razorpayPayCsp(): string {
  const o = RAZORPAY_CSP_ORIGINS;
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline' ${o.script.join(" ")}`,
    `frame-src ${o.frame.join(" ")}`,
    `connect-src 'self' https://*.supabase.co ${o.connect.join(" ")}`,
    `img-src 'self' data: blob: https://*.supabase.co ${o.img.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "form-action 'self' https://api.razorpay.com",
    "base-uri 'self'",
  ].join("; ");
}
