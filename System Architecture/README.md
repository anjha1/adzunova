# Adzunova System Architecture (HLD & LLD)

Repository-verified High-Level Design (HLD) and Low-Level Design (LLD) documentation for **Adzunova**.

> [!IMPORTANT]
> **SVG Rendering Status:** The 14 `.d2` source diagrams are complete and ready, but `.svg` rendering could not run in this environment because the `d2` CLI is not installed (`d2` command not found). Run the regeneration commands below once `d2` is installed.

---

## 1. Diagram Index & Recommended Reading Order

### High-Level Design (`HLD/`)
1. **System Context:** [01-system-context.d2](./HLD/01-system-context.d2) · (`01-system-context.svg` — pending `d2` render)
2. **Container & Domain Architecture:** [02-container-and-domain-architecture.d2](./HLD/02-container-and-domain-architecture.d2) · (`02-container-and-domain-architecture.svg` — pending `d2` render)
3. **End-to-End Collaboration:** [03-end-to-end-collaboration.d2](./HLD/03-end-to-end-collaboration.d2) · (`03-end-to-end-collaboration.svg` — pending `d2` render)
4. **Deployment & Trust Boundaries:** [04-deployment-and-trust-boundaries.d2](./HLD/04-deployment-and-trust-boundaries.d2) · (`04-deployment-and-trust-boundaries.svg` — pending `d2` render)

### Low-Level Design (`LLD/`)
5. **Identity & Access Control:** [01-identity-and-access.d2](./LLD/01-identity-and-access.d2) · (`01-identity-and-access.svg` — pending `d2` render)
6. **Social Accounts & Discovery:** [02-social-accounts-and-discovery.d2](./LLD/02-social-accounts-and-discovery.d2) · (`02-social-accounts-and-discovery.svg` — pending `d2` render)
7. **Booking Negotiation & Quote Engine:** [03-booking-and-quote.d2](./LLD/03-booking-and-quote.d2) · (`03-booking-and-quote.svg` — pending `d2` render)
8. **Agreement & Document Lifecycle:** [04-agreement-and-document-lifecycle.d2](./LLD/04-agreement-and-document-lifecycle.d2) · (`04-agreement-and-document-lifecycle.svg` — pending `d2` render)
9. **Checkout, Capture & Ledger:** [05-checkout-capture-and-ledger.d2](./LLD/05-checkout-capture-and-ledger.d2) · (`05-checkout-capture-and-ledger.svg` — pending `d2` render)
10. **Funds Protection, Delivery & Payout:** [06-funds-protection-delivery-and-payout.d2](./LLD/06-funds-protection-delivery-and-payout.d2) · (`06-funds-protection-delivery-and-payout.svg` — pending `d2` render)
11. **Disputes, Refunds & Recovery:** [07-disputes-refunds-and-recovery.d2](./LLD/07-disputes-refunds-and-recovery.d2) · (`07-disputes-refunds-and-recovery.svg` — pending `d2` render)
12. **Storage & Media Delivery:** [08-storage-and-media.d2](./LLD/08-storage-and-media.d2) · (`08-storage-and-media.svg` — pending `d2` render)
13. **Logical Data Model & Ownership:** [09-data-model-and-ownership.d2](./LLD/09-data-model-and-ownership.d2) · (`09-data-model-and-ownership.svg` — pending `d2` render)
14. **Background Jobs & Reconciliation:** [10-background-jobs-and-reconciliation.d2](./LLD/10-background-jobs-and-reconciliation.d2) · (`10-background-jobs-and-reconciliation.svg` — pending `d2` render)

---

## 2. Legend

- **Solid Green (`#ECFDF5` / `#059669`):** Verified in production / active core persistence (`apps/web`, `identity-service`, MongoDB, Cloudflare R2, First-Party E-Sign).
- **Solid Blue (`#EFF6FF` / `#2563EB`):** Implemented & verified in local tests or Razorpay Test Mode / OAuth (`Checkout`, `Orders`, `Webhooks`, YouTube/Meta OAuth).
- **Dashed Amber (`#FFFBEB` / `#D97706`):** Feature-gated, optional, or unverified in production (Razorpay Route `on_hold`, RazorpayX payouts, ClamAV scanner, Brevo SMTP, Render Cron schedule).
- **Dashed Gray (`#F8FAFC` / `#64748B`):** Scaffold or planned placeholder (`apps/admin`, 18 Express service scaffolds, Python `ai-service`, optional PostgreSQL fallback).
- **Red (`#FEF2F2` / `#DC2626`):** Dispute freeze / untrusted public boundary.

---

## 3. Regenerating `.svg` Files with D2

```bash
for f in "System Architecture/HLD/"*.d2 "System Architecture/LLD/"*.d2; do
  d2 "$f" "${f%.d2}.svg"
done
```

On Windows PowerShell:

```powershell
Get-ChildItem "System Architecture\HLD\*.d2", "System Architecture\LLD\*.d2" | ForEach-Object {
  d2 $_.FullName ($_.FullName -replace '\.d2$', '.svg')
}
```

---

## 4. Repository Evidence Table

| Component / Flow | Repository Evidence (`path:line`) |
|---|---|
| **Next.js Entry, CSP & Security Headers** | `apps/web/next.config.ts:8-51`, `apps/web/src/lib/security/csp.ts:10-65`, `apps/web/src/proxy.ts:39` |
| **Session Auth & Role Fallback** | `apps/web/src/lib/auth.ts:32-90`, `services/identity-service/src/main.ts:11-89` |
| **Social OAuth & Discovery** | `apps/web/src/lib/social/youtube-client.ts:4-16`, `apps/web/src/lib/social/meta-client.ts:24-25`, `apps/web/src/app/api/discovery/creators/route.ts:6-53`, `apps/web/src/lib/social/social-repository.ts:1,88-165` |
| **Bookings & Integer-Paise Quotes** | `packages/money/src/index.ts`, `apps/web/src/lib/bookings/quote-service.ts:26-80`, `packages/payments-db/src/bookings.ts:7-60,236` |
| **Agreements, PDFs & First-Party E-Sign** | `apps/web/src/lib/bookings/agreement-pdf-premium.ts:17-60`, `apps/web/src/lib/bookings/esign-port.ts:46-80`, `apps/web/src/app/api/bookings/[id]/agreement/pdf/route.ts:24-100`, `packages/payments-db/src/agreements.ts:132,604,790` |
| **Checkout, Webhooks, Ledger & Receipts** | `apps/web/src/app/api/bookings/[id]/checkout/route.ts:12-94`, `apps/web/src/app/api/bookings/[id]/payment/route.ts:1-95`, `apps/web/src/app/api/payments/razorpay/webhook/route.ts:12-120`, `apps/web/src/lib/payments/razorpay-adapter.ts:71-250`, `apps/web/src/lib/payments/receipt-pdf.ts:1-80`, `packages/payments-db/src/payments.ts:85-395` |
| **Delivery, Live-Link & Route/Payouts** | `packages/payments-db/src/deliverables.ts`, `apps/web/src/lib/bookings/live-link-verifier.ts:1-30`, `apps/web/src/lib/payments/kyc-payout-ports.ts:140-269` |
| **Disputes & Maker-Checker** | `packages/payments-db/src/disputes.ts`, `apps/web/src/app/api/disputes/route.ts`, `apps/web/src/app/api/admin/disputes/[id]/resolve/route.ts` |
| **Cloudflare R2 Storage & ClamAV** | `apps/web/src/lib/storage/classification.ts:1-70`, `apps/web/src/lib/storage/port.ts:1-60`, `apps/web/src/lib/storage/scanner.ts:1-60`, `apps/web/src/lib/storage/validation.ts:3,278` |
| **Outbox, Queue & Scheduled Worker** | `packages/payments-db/src/outbox.ts:15-80`, `packages/payments-db/src/queue-port.ts:13-70`, `apps/web/src/lib/payments/worker.ts:16-60`, `apps/web/src/app/api/internal/payments-worker/route.ts:24-60` |
| **Scaffolds (Not Active at Runtime)** | `apps/admin/package.json:1-27`, `services/booking-service/src/main.ts:1-20`, `services/ai-service/requirements.txt:1-5` |

---

## 5. Top 3 Diagrams for Your 10-Slide GLA Project Defense

1. **`HLD/02-container-and-domain-architecture.d2`** — Shows the clean deployable split (`@adzunova/web`, `identity-service`, MongoDB, Cloudflare R2, and shared packages) while honestly distinguishing active modules from scaffolds.
2. **`HLD/03-end-to-end-collaboration.d2`** — Walks the panel through the full Brand–Creator deal lifecycle from discovery and negotiation to agreement signing, escrow capture (`FUNDS_SECURED` vs `CAPTURED_NO_ROUTE`), delivery, disputes, and settlement.
3. **`LLD/05-checkout-capture-and-ledger.d2`** — Demonstrates engineering rigor: agreement readiness gates, concurrency locks, Razorpay Test Checkout, raw-body HMAC webhook verification, idempotent double-entry ledger posting, and `fetchPayment` reconciliation.

---

## 6. Assumptions & Verification Gaps

- **Razorpay Route & RazorpayX:** Adapters and tests are implemented locally, but merchant-account activation for Route `on_hold` transfers and RazorpayX payouts is unverified in production.
- **Render Cron Schedule:** `/api/internal/payments-worker` is implemented and Bearer-protected (`INTERNAL_CRON_SECRET`), while external Render Cron job execution schedule cannot be verified from repository files alone.
- **ClamAV & External E-Sign/KYC:** Ports exist behind feature flags (`FEATURE_STORAGE_S4_SCANNER=false`, `ESIGN_PROVIDER=first_party`, `KYC_PROVIDER=off`).
