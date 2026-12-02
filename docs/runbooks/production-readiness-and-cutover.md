# Adzunova Production Readiness & Live-Key Cutover Runbook

## 1. Release Decisions (Post-M8)

| Track | Status | Summary |
|---|---|---|
| **Production Deployment (Live Money Disabled)** | **READY** | Local `HEAD` (`a10336b`+) passes all M6–M8 regressions, TypeScript, production `next build`, and `pnpm secret-check`. Non-payment booking & agreement workflows work safely with `FEATURE_PAYMENTS=false`, `RAZORPAY_MODE=off`, `PAYOUT_PROVIDER=off`, `KYC_PROVIDER=off`, `ESIGN_PROVIDER=off`. |
| **Live Payments / Payouts Activation** | **BLOCKED** | Blocked until: (1) M6.6 staging browser checkout + genuine webhook + Render Cron acceptance pass, (2) Razorpay Route & Smart Collect are activated on the account, (3) KYC/Penny-drop + RazorpayX sandbox checks pass, (4) Counsel/CA approve `tpl_v4_2026_11` (`A-01–A-08`, `C-01–C-25`, `Q-01–Q-04`), and (5) `RAZORPAY_LIVE_MONEY` approval is recorded in `pay_config_approvals`. |

---

## 2. Initial Production Render Configuration (Live Money Disabled)

```env
APP_ENV=production
APP_BASE_URL=https://adzunova.tech
MONGODB_URI=<production_mongodb_uri>
PAYMENTS_MONGODB_DB_NAME=adzunova_payments
FEATURE_BOOKINGS=true
FEATURE_PAYMENTS=false
RAZORPAY_MODE=off
RAZORPAY_LIVE_PROBE_APPROVED=false
PAYOUT_PROVIDER=off
KYC_PROVIDER=off
ESIGN_PROVIDER=off
INTERNAL_CRON_SECRET=<strong_random_bearer_secret>
R2_ACCOUNT_ID=<r2_account_id>
R2_ENDPOINT=https://<account_id>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=<r2_access_key>
R2_SECRET_ACCESS_KEY=<r2_secret_key>
R2_READER_ACCESS_KEY_ID=<r2_reader_key>
R2_READER_SECRET_ACCESS_KEY=<r2_reader_secret>
R2_PUBLIC_BUCKET_NAME=public-assets
R2_PRIVATE_BUCKET_NAME=private-vault
NEXT_PUBLIC_CDN_BASE=https://cdn.adzunova.tech
FEATURE_STORAGE_S4_SCANNER=false
ADZUNOVA_UDYAM_ENTERPRISE_NAME=ADZUNOVA
ADZUNOVA_UDYAM_REGISTRATION_NUMBER=UDYAM-BR-10-0083873
ADZUNOVA_UDYAM_ENTERPRISE_CLASSIFICATION=MICRO
ADZUNOVA_UDYAM_MAJOR_ACTIVITY=SERVICES
ADZUNOVA_UDYAM_VERIFICATION_URL="https://udyamregistration.gov.in/verifyudyambarcode.aspx?verifyudrn=/17yAxuHGxn8GmueaoZ6ykEfUBu8qSB+M/bJRdkB0tk="
```

*(Ensure `R2_DEV_ENDPOINT` and `R2_DEV_ACCESS_KEY_ID` are **NOT** set in production. Keep `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` unset or test-only while `RAZORPAY_MODE=off`.)*

---

## 3. Post-Deploy Smoke Checks (Live Money Off)
1. `GET https://adzunova.tech/api/payments/health` → `200`, `featurePayments: false`, `dbName: "adzunova_payments"`.
2. `POST https://adzunova.tech/api/internal/payments-worker` without header → `401 Unauthorized`.
3. `POST https://adzunova.tech/api/internal/payments-worker` with `Authorization: Bearer <INTERNAL_CRON_SECRET>` and body `{"dryRun":true}` → `200`, `{"ok":true,"dryRun":true,"health":{"configured":true,"reachable":true,"dbName":"adzunova_payments"}}` (read-only check, executes no money jobs).
4. `POST https://adzunova.tech/api/bookings/<id>/checkout` → `503 FEATURE_PAYMENTS_DISABLED` when `FEATURE_PAYMENTS` is off.
5. `POST https://adzunova.tech/api/bookings/<id>/agreement/sign` → `409 AGREEMENT_DRAFT_SIGNING_BLOCKED` while `tpl_v4_2026_11` is `DRAFT`.

---

## 4. Live-Key Cutover Checklist (Owner Steps — Only After Acceptance & Approvals)
1. **Database Isolation & Indexes:** Confirm `adzunova_payments` has zero test bookings/attempts/ledger entries (`runPaymentsIndexBootstrap('up')`), an active `pay_config_versions` record (`activeFeeConfigVersion !== null`), and an active `RAZORPAY_LIVE_MONEY` record in `pay_config_approvals` (`recordConfigApproval`).
2. **Build-Time & Server Keys (Render):**
   ```env
   FEATURE_PAYMENTS=true
   RAZORPAY_MODE=live
   RAZORPAY_KEY_ID=<rzp_live_key_id>
   RAZORPAY_KEY_SECRET=<rzp_live_key_secret>
   NEXT_PUBLIC_RAZORPAY_KEY_ID=<rzp_live_key_id>
   RAZORPAY_WEBHOOK_SECRET=<rzp_live_webhook_secret>
   PAYOUT_PROVIDER=razorpayx
   RAZORPAYX_KEY_ID=<rzpx_live_key_id>
   RAZORPAYX_KEY_SECRET=<rzpx_live_key_secret>
   RAZORPAYX_ACCOUNT_NUMBER=<rzpx_live_account_number>
   RAZORPAYX_WEBHOOK_SECRET=<rzpx_live_webhook_secret>
   KYC_PROVIDER=<setu|cashfree|karza>
   KYC_PROVIDER_API_KEY=<kyc_live_api_key>
   ```
   *(Trigger a clean Render rebuild after changing `NEXT_PUBLIC_RAZORPAY_KEY_ID` since Next.js inlines `NEXT_PUBLIC_*` at build time.)*
3. **Razorpay Live Dashboard → Webhooks:** Register `https://adzunova.tech/api/payments/razorpay/webhook` for `payment.captured`, `order.paid`, `payment.failed`, `transfer.processed`, `settlement.processed`, `refund.processed`, `refund.failed`.
4. **Test-vs-Live Event Isolation:** `RazorpayGatewayAdapter` refuses `rzp_test_*` in `live` mode and `rzp_live_*` in `test` mode; `pay_payment_attempts` & `pay_webhook_events` key by `providerOrderId`, `providerPaymentId`, and `eventId`. Never reuse a staging/test DB for live cutover.

---

## 5. Rollback Procedure (In-Flight Safe)
1. Set `FEATURE_PAYMENTS=false` (and/or `{ key: 'FEATURE_PAYMENTS', enabled: false }` in `pay_feature_flags`) and `PAYOUT_PROVIDER=off` on Render to immediately block **new** checkouts and withdrawals.
2. **Keep** `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `/api/payments/razorpay/webhook`, and `/api/internal/payments-worker` enabled so any in-flight payments, refunds, or settlements already started continue to be received and reconciled cleanly.
