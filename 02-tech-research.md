# Korza Ecommerce: Tech Stack, Vendors, Integrations and Approvals Research (v1, 2026-12-05)

Companion to `01-platform-requirements-baseline.md`. Compiled from six parallel research tracks.

**Evidence tags:** **[V]** = corroborated by a fetched or searched source. **[U]** = from the researcher's background knowledge or thin/conflicting sources; verify before committing. Prices are indicative; vendors rarely publish rate cards, so get written quotes. Several sub-topics were not researched at all (listed in Section 11). Legal items need a lawyer and CA.

---

## 1. Recommended stack at a glance

| Layer | Pick | Main alternative | Evidence |
| --- | --- | --- | --- |
| Backend | TypeScript + NestJS modular monolith | Spring Boot (best for ledgers, slower to staff) | [U] |
| Data access | Drizzle or Kysely + plain SQL migrations (explicit `SELECT FOR UPDATE`, constraints) | Prisma | [U] |
| Database | PostgreSQL 17/18 on RDS Multi-AZ, ap-south-1 (Mumbai); Aurora later | Cloud SQL | [V] Aurora PG18 GA June 2026; verify Mumbai with `describe-db-engine-versions` |
| Extensions | pg_trgm, pg_partman (ledger/events), PostGIS (zones), pgvector (semantic search) | | [U] check each against RDS supported list |
| Cache | Valkey (ElastiCache Mumbai): rate limits, cart, short reservations. Never source of truth for stock | Redis | [U] |
| Events/queues | Postgres transactional outbox -> SQS (or BullMQ / pg-boss). Hand-written saga table first; Temporal self-hosted only if sagas get complex | Kafka (overkill now) | [U] |
| Search | Typesense or Meilisearch, self-hosted Mumbai, fed from outbox; Postgres FTS + pg_trgm as MVP fallback | OpenSearch (later scale) | [U] Hinglish unproven; needs own test set |
| API | REST + OpenAPI (generated clients); Turborepo + pnpm | GraphQL/tRPC (extra cost) | [U] |
| Customer web | Next.js 16.x App Router, Cache Components, tag revalidation, next-intl | | [V] partly (InfoQ Nov 2026) |
| Seller/admin web | React + Vite + TanStack Router/Query + shadcn/ui; Refine or React-Admin for CRUD | | [U] |
| Mobile | React Native + Expo (customer + rider); rider offline via PowerSync or expo-sqlite + outbox | Flutter (official PowerSync SDK) | [U] verify PowerSync/Expo support and Expo SDK version |
| Cloud | AWS Mumbai primary, Hyderabad DR; ECS Fargate (not Kubernetes yet); Terraform/OpenTofu; GitHub Actions | GCP/Azure | [U] |
| CDN/images | CloudFront or Cloudflare; S3 + imgproxy (or ImageKit) | Cloudinary (residency unconfirmed) | [U] |

**Indicative infra cost (small scale, before spikes):** about USD 700-1,500/month (RDS 300-600, ElastiCache 50-150, Fargate 150-400, search EC2 50-100, CDN/S3 50-200) [U, from memory].

**Data-residency rule:** avoid hosted SaaS outside India for personal data (Inngest, Temporal Cloud, Algolia, possibly Cloudinary, PostHog cloud). Self-host in Mumbai where possible.

## 2. Build vs adopt: OPEN DECISION (run a proof of concept)

Two agents disagree:
- Stack track: custom NestJS monolith.
- Ops track: adopt **Medusa (Node/TS) + Mercur marketplace plugin** (vendors, commissions, payouts) [V from search]; alternatives Saleor, Vendure (open-core), Bagisto/Sylius (PHP), Mirakl/Webkul (commercial). Shopify/Magento poor fit. None covers India needs (GST invoicing, COD, UPI, Indian shipping), which are custom work on any engine.

**Recommendation:** 2-week proof of concept before freezing the build path. Test on Medusa+Mercur: vendor onboarding, split payment with the chosen PA, GST invoice per seller GSTIN, COD flow, effective-dated fee engine, and double-entry ledger fit. Decision rule: adopt only if the engine covers roughly 60% of catalog/cart/vendor/admin scaffolding without bending the ledger, order state machine or trust engine. Those three stay custom either way (they are the product). Check Mercur and engine licence/maintenance at decision time. Fallback: Saleor or fully custom.

## 3. Payments, payouts, KYC, tax, accounting

### 3.1 Regulatory frame (RBI PA Directions, 15 Sep 2025) [V]
- A PA may not run a marketplace business; the marketplace is the PA's "merchant". Escrow cannot be used for COD (para 18(b)). Refunds go to original method; chargeback rights unaffected.
- **New risk:** escrow debits to a third party (sellers) on the merchant's direction are allowed only if merchant turnover is above INR 40 lakh (or export above INR 5 lakh), and the third party must be the payee facing the payer. **A new marketplace may not meet the turnover test at launch.** Razorpay accepts a self-declaration where there are no GST filings yet [V]; confirm Cashfree's treatment.
- T+1 settlement per PA-merchant contract; unconfirmed whether the clock can start from delivery. **Hold-until-return-window must use the PA's native delayed-split feature, never your own bank account.**

### 3.2 Payment aggregator with split settlement
| Vendor | Notes | Evidence |
| --- | --- | --- |
| **Cashfree Easy Split (recommended)** | Delayed vendor settlement holdable up to 45 days from transaction (release before day 45 or funds settle to you); instant/scheduled/on-demand vendor settlement; proportional vendor debit on refunds (configurable); disputes withheld from merchant balance; supports non-PG/COD order split accounting; about 0.2% per split extra (page shows 0.20/0.25/0.30%, unclear); vendor onboarding async, ~24 h; batch 50/file | [V] docs |
| Razorpay Route | Most mature; needs turnover > INR 40 lakh (GSTR-3B) or self-declaration, plus written Payer-Payee Transparency declaration; review 5-7 business days; fee ~2% + GST plus per-linked-account transfer fee; no documented hold setting found | [V] docs, fees [U] |
| PayU split / PhonePe PG split | PayU has LazyPay tie-in; PhonePe marketplace routing may need separate approval | [U] |
| Juspay | Orchestration layer, only if multi-PA routing wanted | [U] |
| Stripe India | Invite-only, Connect restricted in India: avoid | [V] |

MDR: about 2% + GST for cards [U]; UPI zero MDR historically; a reported 0.4% UPI P2M MDR above INR 2,000 from 15 Oct 2026 (cap INR 300) conflicts across sources: **check NPCI/RBI** [U]. Refund SLAs not found: ask in RFP.

### 3.3 Payouts and bank verification
Cashfree Payouts (IMPS to INR 2 lakh, UPI to INR 1 lakh, 24x7, bank-account verification; volume pricing, no public rate card) [V docs]. Alternatives: RazorpayX (separate entity/onboarding), Decentro (penny-drop ~INR 2-5/check [U]). Pre-fund the payout account; never use customer escrow for rider/seller payouts.

### 3.4 KYC and e-sign
Surepass (API aggregator) or Signzy for GSTIN, PAN, DL, bank, face match, Aadhaar/DigiLocker; Digio or Signzy for Aadhaar eSign of seller agreements. Alternatives: IDfy, Setu, Karza/Perfios. Indicative PAN INR 1-3, GSTIN INR 1-5 per call [U]. Aadhaar flows need the vendor's UIDAI sub-AUA arrangement: never collect raw Aadhaar yourself. Contracts take ~1-2 weeks [U].

### 3.5 GST, e-invoice, e-way bill, TCS, TDS
Use a GSP: ClearTax API or Masters India (alt Cygnet, IRIS) instead of direct NIC integration. Build the TCS ledger in-house per seller GSTIN and state on taxable value net of returns, then push to the GSP's GSTR-8 API. Marketplace model: seller issues the invoice; use e-invoice APIs only if invoicing on their behalf or invoicing your own commission. TCS 0.5% and TDS 0.1% need CA/CBIC confirmation (CBIC Notification 15/2024-CT).

### 3.6 Accounting
Zoho Books (APIs; journal exports for settlement/commission/TCS/TDS) or Tally (XML/ODBC) [U, not researched].

### 3.7 BNPL, EMI, wallet
- Do **not** run BNPL on a wallet: RBI Digital Lending Directions 2025 require direct borrower-lender flows and ban wallet-based BNPL; Simpl was ordered to stop [V]. Use card/cardless EMI via the PA's EMI module (2-4 weeks [U]); LazyPay/Snapmint as options.
- Wallet: usable only on your own platform and no cash-out/transfer = closed-system PPI (no authorisation). If it settles to third-party sellers it is legally risky (treat as semi-closed, needs RBI authorisation) [V directions]. Safest: refund/store-credit balance only, or a licensed PPI partner for gift cards (Pine Labs/Qwikcilver, Zaggle, Plum: licences unverified).

## 4. Logistics, maps, address, routing, calling

| Area | Pick | Notes | Evidence |
| --- | --- | --- | --- |
| 3PL aggregator | Shiprocket or NimbusPost day 1; Delhivery direct later; ClickPost later for orchestration/NDR | Own courier-adapter layer; canonical statuses (created, picked_up, in_transit, out_for_delivery, ndr, delivered, rto_initiated, rto_delivered, lost); store raw payloads; dedupe (awb,status,timestamp); poll fallback for dropped webhooks. Indicative INR 20-25/500 g (aggregators) vs 40-55+ (direct); COD fee ~INR 26-30 or ~2%; COD remit D+2. Rates conflict: get written cards | [U] vendor-authored |
| Hyperlocal overflow | Shadowfax / Porter | No pricing found | [U] |
| Maps | Hybrid: Google Places/Geocoding on checkout path; self-hosted OSM (Valhalla or OSRM + Photon) for routing/ETA/rider maps; Ola Maps pilot | Google replaced the USD 200 credit with per-SKU free caps (1 Mar 2025); Ola tiered pricing from 1 Sep 2026 (100k free events reported, prepaid credits). **Run a 2-week geocode bake-off on real Jaipur addresses** | [V] partly |
| Mappls | Contact sales | DIGIPIN partner | [U] |
| DIGIPIN | Capture pin-drop lat/lng, store derived DIGIPIN, optional field only | Official India Post repo (open algorithm, ~4 m cells); community libs digipinjs, digipinpy; no confirmation couriers accept it | [V] repo |
| Address quality | Parse (open models: Shiprocket TinyBERT NER micro-F1 0.94; MuRIL NER), then score: field completeness, geocode confidence, distance to pin-drop, pincode-locality match, landmark present, COD risk. Low score -> WhatsApp/IVR confirmation before dispatch | Biggest COD RTO lever | [V] models, scoring [suggestion] |
| Routing/dispatch | VROOM or OR-Tools (self-hosted); batching: rolling 5-10 min window, greedy then small VRP with time windows and capacity, capped by promise slack | Google Route Optimization is per-shipment billed (price not retrieved) | [U] |
| Calls/masking/IVR | Exotel (quoted pricing, per-leg billing) or Knowlarity/MyOperator; voice OTP | TRAI 1601 series for courier/logistics being allocated since Aug 2026: apply; keep service calls separate from marketing | [V] TRAI release |
| Rider app | RN + VisionCamera/ML Kit scanning; SQLite + outbox + idempotency keys per scan/POD; WorkManager sync; foreground-service location with adaptive sampling; OEM battery-saver prompts (Xiaomi/Oppo) | Mock-location flag alone is weak; add Play Integrity at login/shift start only (10k/day default quota), server speed/jump checks, cell/Wi-Fi comparison | [V] Play Integrity docs, rest [U] |
| WMS | In-house inventory + bin module first; adopt WMS only if hubs scale | Not researched | [U] |
| Delivery promise | Heuristic: pick-pack P80 by hub load + routing ETA x zone/time multiplier + handover buffer; show P80; log actuals from day 1; later LightGBM quantile regression after a few thousand deliveries | | [suggestion] |

## 5. Messaging, support, CRM, consent

| Area | Pick | Notes | Evidence |
| --- | --- | --- | --- |
| SMS (DLT) | MSG91 (OTP + voice OTP + WhatsApp OTP fallback); alt Route Mobile, Kaleyra, Gupshup, Fast2SMS; Twilio international only | DLT: entity -> headers (max 11 chars, message-type suffix required since 6 May 2025) -> templates -> consent templates. Allow 1-2 weeks; Hindi/Unicode templates sometimes rejected. ~INR 0.15-0.25 transactional [U] | [V] process, prices [U] |
| OTP chain | SMS -> WhatsApp authentication template (~INR 0.115 + BSP markup) -> voice OTP | Pumping defences: +91 allowlist, per-number/IP/ASN limits, captcha/attestation, resend caps, sent-vs-verified ratio alerts, block virtual/premium ranges | [U] |
| WhatsApp | Meta Cloud API direct (no markup) if engineers available; else Gupshup/Interakt; AiSensy/WATI for no-code campaigns | Reported rates: marketing ~INR 0.86 (~1.02 with GST), utility/authentication ~INR 0.115, service window free; Meta rate cards effective 1 Jul 2026 with changes 1 Oct 2026 (India impact unconfirmed): **confirm in Business Manager**. Business verification ~2-10 working days; templates minutes-24 h; tier limit starts 250 users/day. Interactive buttons/Flows cover order-confirm, seller-accept, rider-reschedule | [V] pricing secondary, onboarding [U] |
| Email | AWS SES (Mumbai) for transactional; Resend or Postmark alternatives | SPF/DKIM/DMARC (none -> quarantine -> reject), separate marketing subdomain, one-click unsubscribe | [U] |
| Push/journeys | FCM + Novu (workflows) now; MoEngage/CleverTap later (~INR 1-3 lakh/yr+) | | [U] |
| Support desk | Freshdesk/Freshchat (INR billing, WhatsApp) or Zoho Desk; Chatwoot self-hosted as lowest cost; bots Haptik/Yellow.ai/Gupshup; IVR Exotel/Knowlarity | | [U] |
| NCH | Free voluntary **Convergence Programme**: online form, head of customer service + single point of contact, CEO/MD undertaking on letterhead; partners receive complaints in real time (1,142 partners Sep 2025). **No public API/INGRAM docs found**: ask DoCA; plan email/manual path into the support desk | [V] |
| Consent (DPDP) | Build own consent ledger in Postgres (purpose, timestamp, channel, notice version, withdrawal). Consent-manager registration opened ~Nov 2026 but no registered list found; do not depend on a vendor | [V] |
| Status page | Better Stack or Instatus (Atlassian Statuspage costlier) | | [U] |

## 6. AI, LLM and ML

### 6.1 LLMs [V pricing, Anthropic pricing page; USD per 1M tokens in/out]
Fable 5.2 8/40; Opus 5.5 4/20; Sonnet 5.5 2/10; Haiku 5.5 0.10/0.50 (0.50/2.50 above 100k prompt). Batch 50% off; cache reads 0.05-0.1x input. Newer tokenizer yields ~30% more tokens and Devanagari already tokenizes expensively: **benchmark real Hindi token counts**. Regional endpoints on Bedrock/Vertex carry +10%. First-party API has no India geo option.
- **Residency:** Bedrock India cross-region profile (Mumbai/Hyderabad, ~29-30 Sep 2026) covers Opus 5, Sonnet 5, Haiku 4.5 [V]; **5.5-model availability in India unconfirmed**: check model cards.
- **Launch split:** Sonnet 5.5 for the shopping agent and tool calls (prompt-cached policy prompt); Haiku 5.5 for classification, moderation, summaries, attribute extraction (batch where latency allows); Opus/Fable for escalations and evals only; Gemini Flash as challenger for photo-to-listing/OCR; Sarvam or self-hosted open model later for cheap bulk Indic tasks once your eval shows parity. LiteLLM fallback to a second provider.
- **Benchmarks:** no independent Indic comparison found; public leaderboards are fragmented and vendor-reported. **Build a 300-500 prompt Hinglish eval set** scored by native speakers + LLM judge before choosing.

### 6.2 Speech and translation
Sarvam primary (Saaras STT ~INR 30/h, ~45/h with diarization; Bulbul TTS ~INR 15-30 per 10k chars; confirm DPA/residency) [V pricing page]. IndicWhisper/IndicTrans2 self-host option (old 2023 WER numbers; retest). Bhashini: terms say APIs are for proof of concept; use only as fallback/long-tail [U]. Skip Whisper for production Indic. Voice pipeline budget 1-1.5 s.

### 6.3 Search/semantic
BGE-M3 (dense+sparse) leads Indic retrieval benchmarks (Hindi-BEIR NDCG@10 47.3 vs 39.9 mE5) [V]; add bge-reranker-v2-m3. Hinglish: normalise with LLM/transliteration, then BM25 n-grams + BGE-M3 + reranker. Vector store: pgvector at launch; OpenSearch if hybrid + LTR at scale; Qdrant middle option (watch filtered-recall). LTR: LightGBM LambdaMART after a few months of click/order logs.

### 6.4 Classic ML [U, standard practice]
| Use case | Algorithm | Phase |
| --- | --- | --- |
| Fraud, COD/RTO risk, return abuse | LightGBM/XGBoost, calibrated probabilities, rules on top | Launch |
| Price/listing anomalies | Isolation forest + robust z-scores per category | Launch |
| ETA | LightGBM quantile (P50/P90) | Launch (after data) |
| Seller account linking | Graph features (shared device/phone/bank/address), networkx | Later |
| Demand forecast | LightGBM global model (TFT only if justified) | Later |
| Recommendations | Popularity + co-purchase, then ALS/two-tower | Later |
| Visual search | SigLIP/CLIP embeddings in vector store | Later |
| Fake reviews | LightGBM on behaviour + LLM text score (not LLM alone) | Wave 1 |

MLOps: MLflow + BentoML (or Modal for burst GPU); defer feature store until 5+ models share features.

### 6.5 LLM operations and guardrails [U]
LiteLLM gateway (budgets, fallback, caching); Langfuse self-hosted; Promptfoo in CI with golden Hinglish set; Presidio + custom recognisers for Aadhaar/PAN/UPI/phone. **Policy in code, not prompt**: LLM proposes a tool call; a deterministic policy engine approves with amount caps and human escalation; log everything. Never auto-assign HSN (human confirms against master).

### 6.6 Image
Background removal: self-host BiRefNet/rembg (compute only); remove.bg ~USD 0.10-0.18/image is too costly at volume [V]. Label OCR: Gemini or Claude vision (classic OCR weak on Indic) with Google Vision fallback. Moderation: LLM/classifier plus human for borderline; **NSFW/counterfeit vendors not researched**.

### 6.7 DPDP for AI
Redact PII before any LLM call; prefer in-India inference; consent for voice/chat data; retention limits; processor DPAs; parental consent for under-18s; get legal review of final cross-border notifications.

## 7. Operations, security, analytics, tooling

| Area | Pick | Notes | Evidence |
| --- | --- | --- | --- |
| Observability | OpenTelemetry SDKs + Sentry (errors, mobile crashes); metrics/traces/logs via Grafana Cloud or self-hosted SigNoz/Grafana-Loki-Tempo in India region; Better Stack/UptimeRobot for uptime | Keep **180-day logs in India** (CERT-In) regardless of tool | [V] CERT-In |
| On-call | incident.io, Better Stack or Grafana Cloud IRM | **Avoid Opsgenie (end of support 5 Apr 2027) and Grafana OnCall OSS (archived 24 Mar 2026)** | [V] |
| Product analytics/flags | PostHog self-hosted in India (analytics, replay, flags, experiments); alt GrowthBook, Unleash | Check DPDP cross-border if cloud | [U] |
| BI | Postgres read replica + Metabase; ClickHouse when event volume demands; dbt after ~10 models; defer Airbyte/Dagster | | [U] |
| Edge security | Cloudflare (WAF, bot, Turnstile, DDoS) or AWS WAF+Shield | | [U] |
| Secrets | AWS Secrets Manager or Doppler (skip self-hosted Vault) | | [U] |
| Code security | Semgrep, Trivy, Dependabot/Renovate, gitleaks, OWASP ZAP in CI | | [U] |
| Pen test | CERT-In empanelled auditor, book 4-6 weeks ahead; confirm on cert-in.org.in | No vendor verified | [U] |
| Mobile integrity | Play Integrity API (Android), App Attest (iOS) | | [V] |
| Fraud | Start with rules + PA risk signals + Turnstile; add Bureau/Shield/Thirdwatch/Signifyd/Riskified when losses justify | | [U] |
| Dev tooling | MCP: Context7, GitHub, Playwright, Chrome DevTools, Sentry, Linear/Notion, Postgres (**read-only credentials; never prod write**). Tests: Vitest/Jest, Playwright, k6 (sale-day spikes at 5-10x, at least 3 weeks pre-launch), Testcontainers, Pact only if services split. Docs: OpenAPI + Scalar/Redoc; Figma + Storybook | | [U] |

## 8. Approvals, registrations and contracts: critical path

Start in parallel now; items marked **(long)** gate the launch date. Lead times are estimates [U] unless marked.

| # | Item | Lead time | Notes |
| --- | --- | --- | --- |
| 1 | Pvt Ltd incorporation, PAN, TAN, bank account | 1-2 wk | Prerequisite for almost everything |
| 2 | GST registration as e-commerce operator (+TCS/GSTR-8) | 1-3 wk | Operator cannot use composition. Seller registration rule: **CA decision** (inter-state sellers need GST; intra-state small goods sellers may be exempt) |
| 3 | Shops & Establishment, Udyam, professional tax, PF/ESI | 1-4 wk | State-specific |
| 4 | Trademark filing (brand/logo) | file now; 8-18 months to register | Filing is enough to launch |
| 5 | **PA onboarding (Cashfree/Razorpay) incl. Rs 40 lakh turnover/self-declaration + Payer-Payee Transparency declaration (long)** | 2-4+ wk | Docs: incorporation, PAN, GST, bank proof, director KYC, website + policy pages. Ask the Section 12 questions in writing |
| 6 | DLT registration (entity, headers, templates) (long) | 1-2 wk | Submit templates early; main schedule risk |
| 7 | WhatsApp Business verification + templates (long) | 1-3 wk | Needs GST, incorporation docs, domain/website |
| 8 | TRAI 1601 series application | when onboarding reaches it | For rider/customer service calls |
| 9 | Google Play org account (D-U-N-S), data safety form, in-app + web account deletion, privacy policy; Apple org account (D-U-N-S 1-2 wk), privacy labels, App Review | 2-4 wk incl. review rounds | Complete Android developer verification early (India date not found) |
| 10 | Grievance officer, nodal officer, resident officer; display seller details, country of origin, return policy | before launch | Per E-Commerce Rules; Amendment from 1 Jan 2027 |
| 11 | **NCH Convergence Programme** application (CEO/MD undertaking) | unknown | No public API: ask DoCA |
| 12 | DPDP readiness: notices, consent ledger, breach process (intimation without delay, detailed report in 72 h), retention/erasure, DPO contact | build into P0 | Core duties ~13 May 2027, inside/at start of launch window |
| 13 | CERT-In: point of contact, 180-day India logs, 6-hour reporting runbook | before launch | |
| 14 | Pen test by CERT-In empanelled auditor | book 4-6 wk ahead | |
| 15 | Category licences: FSSAI, BIS, Legal Metrology, drug rules (avoid medicines) | per category | Sellers' obligation, platform enforces display |
| 16 | Rider classification + insurance; gig-worker rules (Social Security (Central) Rules 2026: e-Shram registration within 45 days of commencement; 1-2% of turnover capped at 5% of payouts; rate/start date unnotified) | legal advice early | Rajasthan Act 2023 and other states |
| 17 | EPR registration (CPCB common portal) where applicable | per category | |
| 18 | KYC vendor, GSP, courier aggregator, telephony contracts | 1-2 wk each | Written rate cards |
| 19 | ONDC onboarding | post-launch | Optional |

## 9. Cost lines to budget (monthly, order-of-magnitude)

Infra USD 700-1,500 [U]; SMS INR 0.15-0.25/msg [U]; WhatsApp utility INR ~0.115, marketing ~INR 0.86 + BSP markup [V secondary]; LLM per Section 6.1 (benchmark Hindi tokens); Sarvam STT ~INR 30/h [V]; KYC calls INR 1-5 each [U]; PA ~2% cards + split fee ~0.2%/split [U/V]; 3PL INR 20-55/500 g + COD fee [U]; maps per SKU after free caps [V]; pen test and DLT/entity fees one-off.

## 10. Top risks

1. **PA eligibility/hold mechanics**: Rs 40 lakh turnover test; whether T+1 and delayed split fit the return-window hold.
2. **Schedule**: DLT template rejections, Meta verification, PA marketplace KYC, app-store review rounds; DPDP lands at launch.
3. **Hindi/Hinglish quality** for search, LLM and speech is unproven: build eval sets first; Hindi tokenisation raises cost.
4. **Tier-2 address/POI quality** in self-hosted maps: run bake-off.
5. **Ledger/inventory correctness** under sale-day spikes (DB constraints, idempotency, pooler, load tests).
6. **Rider offline sync conflicts**: pick sync engine early.
7. **Rider classification** and levy exposure.
8. **Retired/changing tools and prices** (Opsgenie, Grafana OnCall, Meta, Google, Ola, TRAI): pin versions and re-check before signing.
9. **Autonomous refunds**: hard caps, policy engine, audit log.
10. **Build-vs-adopt** wrong call: mitigate with the 2-week PoC.

## 11. Not researched or unverified: verification backlog

Not researched: WMS tools; Ecom Express/DTDC/India Post/Vamaship/Pickrr specifics; Locus/FarEye/LogiNext/Routific; Knowlarity/Ozonetel/MyOperator/Servetel/Twilio voice; Tera/Zoho for GST; Zoho Books/Tally integration depth; UPI AutoPay/tokenisation per PA; NSFW/counterfeit moderation vendors; Bhuvan/Barikoi/GraphHopper; Paytm PG marketplace; Juspay.
Unverified: all [U] prices and lead times; Mumbai availability of Aurora PG18, specific extensions and 5.5 Claude models; PowerSync + Expo; UPI MDR change from 15 Oct 2026; TCS 0.5% / TDS 0.1% / Section 393(1); Meta India rate card; Google Route Optimization price; Ola per-unit rates; NCH technical integration.

## 12. Written questions to send to payment aggregators (Cashfree, Razorpay)

1. Does our marketplace model (delayed split, release after return window up to ~45 days) comply with the RBI PA Directions and your product terms?
2. We are pre-revenue: what is the treatment of the Rs 40 lakh turnover test and the Payer-Payee Transparency declaration? Is a self-declaration accepted?
3. Can T+1 settlement to us and split/hold to sellers run from delivery, not capture? What happens at the 45-day limit?
4. Refund behaviour after splits, partial refunds, disputes and chargebacks; proportional vendor debits; refund SLAs.
5. Handling COD orders in split accounting (outside escrow) and reconciliation reports.
6. Exact fees: MDR by instrument, per-split fee, payout fees, penny-drop, EMI; UPI MDR changes.
7. UPI AutoPay, card tokenisation, EMI/cardless EMI, risk tooling, webhook signature and idempotency support.
8. Onboarding documents, timeline, vendor (seller) KYC requirements, batch onboarding limits.

## 13. Immediate next actions

1. Start in parallel: company/GST, DLT, Meta verification, PA application, D-U-N-S for app stores, trademark filing.
2. Send the Section 12 questions; collect written rate cards (3PL, KYC, GSP, telephony, WhatsApp BSP, SMS).
3. Run the 2-week build-vs-adopt PoC (Medusa+Mercur vs custom) and the Jaipur geocode bake-off.
4. Build the Hinglish eval set (search, assistant, speech) before LLM/embedding selection.
5. Resolve legal items: seller GST eligibility, wallet/PPI scope, rider classification, FDI status.
6. Build the unit-economics model (baseline Section 8) using the real quotes.
