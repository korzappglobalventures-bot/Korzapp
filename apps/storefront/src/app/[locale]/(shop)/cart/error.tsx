"use client";

import { SignedInErrorView } from "../../../../features/cart/route-error";

export default function RouteError({ reset }: { error: Error; reset: () => void }) {
  return <SignedInErrorView namespace="checkout" reset={reset} />;
}
