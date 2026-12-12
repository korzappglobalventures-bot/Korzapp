import { Alert, Card } from "@korza/ui";
import type { OrdersT } from "./orders-t";
import type { DeliveryCode } from "./tracking-api";

/**
 * The 6-digit code the customer gives the seller when the parcel arrives or is collected. Shown only while a shipment is on its way or ready to collect.
 * The wording tells the customer to keep it to themselves until then: anyone who knows it can mark the order delivered.
 */
export function DeliveryCodesView({ codes, t }: { codes: DeliveryCode[]; t: OrdersT }) {
  if (codes.length === 0) return null;
  const tt = t as unknown as (k: string, v?: Record<string, string>) => string;
  return (
    <section aria-labelledby="delivery-codes-heading" className="flex flex-col gap-2">
      <h2 id="delivery-codes-heading" className="text-lg font-semibold">
        {tt("deliveryCodes.heading")}
      </h2>
      <Alert variant="info">{tt("deliveryCodes.warning")}</Alert>
      <ul className="flex flex-col gap-2">
        {codes.map((c) => (
          <li key={c.shipmentId}>
            <Card className="flex flex-col gap-1 p-4">
              <p className="text-sm text-muted-foreground">
                {tt(c.kind === "pickup_code" ? "deliveryCodes.pickup" : "deliveryCodes.delivery", {
                  seller: c.sellerName,
                })}
              </p>
              <p
                className="text-3xl font-semibold tracking-widest tabular-nums"
                aria-label={c.code.split("").join(" ")}
              >
                {c.code}
              </p>
            </Card>
          </li>
        ))}
      </ul>
    </section>
  );
}
