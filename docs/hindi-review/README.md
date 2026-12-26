# Hindi native review list

Every Hindi string is in `hindi-strings.csv` (UTF-8 with BOM, opens in Excel or Sheets): columns priority, app, namespace, key, english, hindi, and two empty columns for the reviewer (verdict, suggestion). Source files: `packages/i18n/locales/hi/*.json`. Wording rules: `docs/HINDI-GLOSSARY.md`.

No native speaker has reviewed any of these yet. The tests only check that keys and placeholders match English, that Hindi differs from English, and the glossary spelling rules.

## What to check
- Natural, polite shop-owner Hindi (aap form); no machine-translation stiffness.
- Glossary terms used consistently (settlement, payout, deposit, pincode, OTP, GST, COD).
- Money, dates and numbers read right; `{placeholders}` kept and the sentence still works around them.
- Gender-neutral forms where the text addresses the seller (for example "पहुँचाता/पहुँचाती").
- Strings marked `[TBD]` in English are kept as markers on purpose; do not translate the marker, only the sentence.

## Priority 1: seller and admin screens built in this phase (778 strings)
New in the last steps: delivery zones, cut-off and slots (`delivery` keys timing_*, zones_*), delivery photo (`fulfilment` delivery_photo*), product delete (`products` actions delete*, errors delete*), bank change and finance activity (`finance`, `adminFinance`), notifications, dashboard charts.

| Namespace | App | Strings |
|---|---|---|
| adminFinance | admin | 141 |
| dashboard | seller | 37 |
| delivery | seller | 79 |
| earnings | seller | 32 |
| finance | seller | 148 |
| fulfilment | seller | 80 |
| notifications | seller | 43 |
| products | seller | 218 |

## Priority 2: other seller and admin screens (1104 strings)
| Namespace | App | Strings |
|---|---|---|
| adminCatalogGovernance | admin | 135 |
| adminCatalogWaves | admin | 72 |
| adminDashboard | admin | 60 |
| adminDeliveryExceptions | admin | 81 |
| adminFees | admin | 97 |
| adminReturns | admin | 110 |
| adminReviews | admin | 39 |
| adminSellers | admin | 94 |
| adminSupport | admin | 71 |
| moderation | admin | 48 |
| onboarding | seller | 205 |
| sellerReviews | seller | 38 |
| sellerSupport | seller | 54 |

## Priority 3: storefront and shared (1233 strings)
| Namespace | App | Strings |
|---|---|---|
| account | storefront/shared | 13 |
| auth | storefront/shared | 22 |
| catalog | storefront/shared | 71 |
| checkout | storefront/shared | 179 |
| common | storefront/shared | 17 |
| legal | storefront/shared | 85 |
| mfa | storefront/shared | 23 |
| orders | storefront/shared | 427 |
| privacy | storefront/shared | 105 |
| pwa | storefront/shared | 8 |
| reviews | storefront/shared | 70 |
| search | storefront/shared | 59 |
| store | storefront/shared | 54 |
| support | storefront/shared | 72 |
| wishlist | storefront/shared | 28 |

Not part of this list: the legal and policy pages hold structure only; their real text and its Hindi need the client's lawyer.

## Draft wording to confirm (review follow-ups, 0106)
The six report reasons (`reviews.json` `report.reasons.*` and `adminReviews.json` `reportReasons.*`) and the report and edit messages are DRAFT wording `[TBD wording]` in English and Hindi, not yet seen by a native speaker or the client.

## Admin Sellers directory (separate sheet)
`hindi-strings-admin-sellers.csv` lists every current `adminSellers` key (125 strings, the real-data directory, seller detail and the seller success funnel), with an extra `where` column that says which screen shows it. It **supersedes the 94 `adminSellers` rows in `hindi-strings.csv`**, which came from the deleted UI-only mock; review the new sheet and ignore those old rows. Same columns otherwise; fill `reviewer_verdict` and `reviewer_suggestion`. The Hindi text is unchanged by this sheet.


## Synonym sheet round trip
`search-synonyms-hindi.csv` can be uploaded on admin `/search-synonyms` after review: the verdict column takes `ok`, `change` (with the new words in `suggestion`), `remove` or `add`; an empty verdict changes nothing. The page shows every change before it is applied.

## Categories, attributes and choices (2026-12-26): `hindi-strings-categories.csv`

About 350 rows, priority 2. They are DATA in the database, not locale files: the Hindi name of each category (`catalog.category.name_hi`), the Hindi label of each category attribute (`label_hi`) and the Hindi word of each dropdown choice (`enum_values_hi`), plus the few screen strings added with them. They were written by the developer and have not been read by a native speaker.

- **Where a correction goes:** edit the Hindi column and send the sheet back; the fixes are applied either to `supabase/seed/dev_catalog_categories.sql` (and the hosted dev data) or, since migration 0282, by staff in admin Catalog governance (Hindi label and Hindi words on the attribute form; the category's Hindi name has its own field there).
- **What to check:** the wording a shopper or a seller would actually say (for example "बालियाँ और झुमके" for earrings, "कुल मात्रा" for net quantity); borrowed words written one way (see `docs/HINDI-GLOSSARY.md`); a label that is read next to a number or a unit still makes sense; choices that must stay in the same order as the English list.
- **Not translated on purpose:** brand and licence names (FSSAI, BIS), units such as kcal, and the stored English choice (what is saved in a product stays English; only the display word changes).
