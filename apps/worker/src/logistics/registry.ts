// The hyperlocal providers enabled by configuration. The mock runs only outside production (and only with its own secret set, or the dev default outside
// production); Porter and Shadowfax are always registered as stubs so a provider_account row that names them gives a clear "not configured" instead of a crash.
import type { HyperlocalProvider } from "./adapters/provider.js";
import { DEV_MOCK_HYPERLOCAL_SECRET, MockHyperlocalProvider } from "./adapters/mock-provider.js";
import { buildShadowfaxStub } from "./adapters/porter-provider.js";
import { PORTER_CONTRACT } from "./adapters/porter-contract.js";
import { PorterProvider } from "./adapters/porter-adapter.js";

export type HyperlocalRegistry = ReadonlyMap<string, HyperlocalProvider>;

export interface RegistryConfig {
  NODE_ENV: "development" | "test" | "production";
  MOCK_HYPERLOCAL_WEBHOOK_SECRET?: string | undefined;
  MOCK_HYPERLOCAL_STEP_SECONDS?: number | undefined;
}

export function buildHyperlocalRegistry(cfg: RegistryConfig): HyperlocalRegistry {
  const m = new Map<string, HyperlocalProvider>();
  const secret =
    cfg.MOCK_HYPERLOCAL_WEBHOOK_SECRET ??
    (cfg.NODE_ENV === "production" ? undefined : DEV_MOCK_HYPERLOCAL_SECRET);
  if (cfg.NODE_ENV === "production" && cfg.MOCK_HYPERLOCAL_WEBHOOK_SECRET) {
    throw new Error(
      "invalid_worker_config: the mock hyperlocal provider must not run in production",
    );
  }
  if (secret)
    m.set("mock", new MockHyperlocalProvider(secret, cfg.MOCK_HYPERLOCAL_STEP_SECONDS ?? 20));
  // Porter: the real adapter machinery on an all-unknown contract, so it throws provider_not_configured before any network call until the contract is filled in.
  m.set(
    "porter",
    new PorterProvider({
      contract: PORTER_CONTRACT,
      getSecret: (name) => process.env[name],
      apiSecretName: "PORTER_API_KEY",
      webhookSecretName: "PORTER_WEBHOOK_SECRETS",
    }),
  );
  m.set("shadowfax", buildShadowfaxStub());
  return m;
}
