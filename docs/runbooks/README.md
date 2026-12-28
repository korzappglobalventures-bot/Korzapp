# Runbooks (required at launch, 05 section 37)

Gateway outage, OTP/SMS outage, WhatsApp outage, hyperlocal provider outage, courier outage, price/stock bug (kill switch + reversal), data breach (DPDP 72 h, CERT-In 6 h), DB failover/restore, sale-day control room, DLQ growth, recon break above threshold.
One file per runbook, written before launch (PHASES.md M5).

Working runbooks for the build itself (not launch runbooks): [parallel-lanes.md](parallel-lanes.md) (who may touch what, reserved migration numbers), [staff-access-live-check.md](staff-access-live-check.md).

Before-launch cleanup of everything the developers left switched on for testing (mock payments, any-number OTP sign-in, instant test payouts, test numbers, demo seeds, dev keys): [dev-only-removal.md](dev-only-removal.md).
