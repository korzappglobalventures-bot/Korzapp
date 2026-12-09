# infra

Deployment definitions: ECS Fargate (storefront, worker), CloudFront, Valkey, Cloudflare (WAF, Turnstile, Waiting Room), secrets vault, observability. Hosting is decided by the platform gates G1-G5 and the 2-week hosting proof of concept (`docs/ARCHITECTURE.md` 5; `docs/PHASES.md` Phase 0). IaC tool is `[TBD]`. Do not add infra code before those gates close.
