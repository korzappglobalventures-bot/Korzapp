import { NextResponse, type NextRequest } from "next/server";
import { parseCheckoutResult, UUID } from "../../../features/checkout/razorpay-flow";

// Redirect mode (WebView, installed PWA): Razorpay POSTs the result here after a payment. This is a CROSS-SITE post, so the session cookie is
// not sent (SameSite) and the route cannot confirm anything itself. It only validates the shape and sends the browser on (303) to the signed-in pay
// page with the three fields, where the page runs the normal confirm (signature + Razorpay lookup + database checks). The fields are not secrets
// (the signature is useless without the key secret). Outside the proxy matcher on purpose.
export async function POST(req: NextRequest, ctx: { params: Promise<{ orderId: string }> }) {
  const { orderId } = await ctx.params;
  if (!UUID.test(orderId)) return new NextResponse(null, { status: 404 });
  const origin = req.nextUrl.origin;
  let result = null;
  try {
    const form = await req.formData();
    result = parseCheckoutResult({ get: (k: string) => form.get(k) });
  } catch {
    result = null;
  }
  const hi = req.nextUrl.searchParams.get("l") === "hi";
  const to = new URL(`${hi ? "/hi" : ""}/pay/${orderId}`, origin);
  if (result) {
    to.searchParams.set("razorpay_order_id", result.razorpay_order_id);
    to.searchParams.set("razorpay_payment_id", result.razorpay_payment_id);
    to.searchParams.set("razorpay_signature", result.razorpay_signature);
  } else {
    to.searchParams.set("rp", "failed");
  }
  return NextResponse.redirect(to, 303);
}
