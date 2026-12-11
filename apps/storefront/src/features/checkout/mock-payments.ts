import "server-only";

/**
 * True only when the SERVER env `PAYMENTS_MOCK_ENABLED` is exactly "1" (dev and test servers; see
 * apps/storefront/.env.example). It gates the "Pay online (test mode)" checkout option, the
 * /pay/{orderId} test payment page and its actions. The database enforces the same rule a second
 * time: api.dev_simulate_payment refuses (dev_only) on any database without the dev marker.
 * Never expose this as a NEXT_PUBLIC_ variable.
 */
export function mockPaymentsEnabled(): boolean {
  return process.env["PAYMENTS_MOCK_ENABLED"] === "1";
}
