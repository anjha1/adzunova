# Adzunova Admin Gateway — Engineering Work Log

> Running log of architecture decisions, implemented modules, database adapters, routes, and verification results for `apps/admin` (`admin.adzunova.tech`) and `services/admin-api`.

---

## Preflight & Phase 0 — Audit and ADRs (2026-12-12)
- **What was audited:**
  - `docs/engineering-rules.md` (truth, proof, integer-paise money, fail-closed security, responsive UI).
  - `apps/web/src/app/api/auth/google/route.ts` and `apps/web/src/app/api/auth/callback/google/route.ts` (public OAuth delegating to `services/identity-service`).
  - `apps/web/next.config.ts` and `apps/web/src/lib/security/csp.ts` (public CSP headers).
  - Identified legacy admin route `apps/web/src/app/api/admin/disputes/[id]/resolve/route.ts` inside `apps/web` to be isolated/migrated later.
  - Verified `apps/admin` had only a Next.js `16.4.6` + Tailwind `4.3.3` scaffold without `src/`.
- **Documents & ADRs created:**
  - `docs/admin/admin-spec.md` — Baseline specification for the isolated admin console and Super Admin gateway.
  - `docs/decisions/ADR/019-separate-admin-origin-and-gateway.md` — Separate `apps/admin` + `services/admin-api` on `admin.adzunova.tech`, isolated from `apps/web` and `adzunova_identity`.
  - `docs/decisions/ADR/020-admin-identity-mode-and-google-oidc-pkce.md` — `ADMIN_IDENTITY_MODE` (`allowlist_sub` with startup guard vs `workspace_domain` `hd=adzunova.tech`), Google OIDC Authorization Code + PKCE (`S256`) + JWKS verification + `sub`-binding.
  - `docs/decisions/ADR/021-admin-passkeys-webauthn-and-sessions.md` — Mandatory `@simplewebauthn` v13 passkeys (`RP_ID=admin.adzunova.tech`, min 2 authenticators, UV required), `__Host-` server-side sessions, bootstrap & break-glass.

---

## Phase 1 — Skeleton, Security Headers, Database Schema & Login Page (2026-12-12)
- **Created `services/admin-api` (Express 5 + TypeScript + Zod, port `4102`):**
  - `services/admin-api/src/config.ts`: Env schema + `assertIdentityModeAllowed` startup guard (refuses `allowlist_sub` if `LIVE_MONEY_MODE=true` or `activeStaffCount > 1`).
  - `services/admin-api/migrations/001_staff_schema.sql` & `src/db/migrate.ts`: Optional PostgreSQL `staff` schema with immutable `staff_audit_logs` trigger.
  - `services/admin-api/src/main.ts`: `X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`, `Cache-Control: no-store`, `/robots.txt`, `/health`, `/health/live`.
- **Configured `apps/admin` (Next.js 16.4.6, port `3001`):**
  - `apps/admin/next.config.ts`: Strict CSP (`default-src 'self'`, `object-src 'none'`, `frame-ancestors 'none'`, `form-action 'self' https://accounts.google.com`), `X-Robots-Tag: noindex, nofollow`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, HSTS in production.
  - `apps/admin/src/app/robots.ts`: `Disallow: /`.
  - `apps/admin/src/app/login/page.tsx` & `src/components/admin-login-card.tsx`: Minimal dark/light `/login` page with Google-branded "Sign in with Google" button, monitoring notice, and all required UI states (`idle`, `loading`, `redirecting`, `denied`, `rate_limited`, `suspended`, `invite_invalid`, `maintenance`, `google_unreachable`, `passkey_required`, `enrollment_required`).
- **Verification:** `admin-api` typecheck/build, `admin` typecheck/build, and `pnpm secret-check` passed (`exit 0`).

---

## Phase 2 — Google OIDC, PKCE, JWKS Verification & `sub` Binding (2026-12-12)
- **Database alignment:** Because Adzunova currently runs **MongoDB** and **Cloudflare R2** in production/dev, added a `StaffStore` port (`services/admin-api/src/domain/staff-store.ts`) with:
  - `MongoStaffStore` (`services/admin-api/src/infrastructure/mongo-staff-store.ts`) targeting isolated database `adzunova_admin` (`ADMIN_MONGODB_DB_NAME`), separate from `adzunova_identity`.
  - `MemoryStaffStore` (`services/admin-api/src/infrastructure/memory-staff-store.ts`) for fast isolated tests.
- **Google OIDC + PKCE (`services/admin-api/src/auth/google-oidc.ts`):**
  - `createPkcePair()` (`S256`), 5-minute signed `preLoginToken` (`state`, `nonce`, `codeVerifier`, `inviteToken`), `buildGoogleAuthorizationUrl()` (`openid email profile`, `prompt=select_account`), `exchangeGoogleCode()` (discards Google access/refresh tokens), and `verifyGoogleIdToken()` via `jose` + Google JWKS.
- **Login Policy (`services/admin-api/src/auth/login-policy.ts`):**
  - Enforces `workspace_domain` (`hd === allowedGoogleDomain`) vs `allowlist_sub`.
  - Single-use invitation binding on first login, strict `sub`-only matching on subsequent logins, `SUSPENDED` blocking, `ENROLLMENT_REQUIRED` / `MFA_PENDING` session creation, and SHA-256 hash-chained `staff_audit_logs`.
- **`apps/admin` OAuth Proxy Routes:**
  - `apps/admin/src/app/api/auth/google/init/route.ts` & `callback/route.ts` using `__Host-admin_prelogin` / `__Host-admin_mfa` cookies in production.
- **Verification:** `services/admin-api/tests/google-oidc.test.ts` (5/5 passed), typechecks, builds, and `pnpm secret-check` passed (`exit 0`).

---

## Phase 3 — WebAuthn Passkeys, Active Sessions & Step-Up (2026-12-12)
- **Packages installed:** `@simplewebauthn/server` in `services/admin-api` and `@simplewebauthn/browser` in `apps/admin`.
- **Store extensions:** Extended `StaffStore`, `MemoryStaffStore`, and `MongoStaffStore` (`services/admin-api/src/domain/staff-store.ts`, `src/infrastructure/mongo-staff-store.ts`, `src/infrastructure/memory-staff-store.ts`) for:
  - `staff_webauthn_credentials` (credential ID, binary publicKey, signature counter, transports, hardware key flag, label).
  - `staff_webauthn_challenges` (single-use atomic `findOneAndUpdate` challenge consumption).
  - `staff_sessions` (idle/absolute expiry, step-up window, concurrent session listing, single & global revocation).
- **WebAuthn & Session Service (`services/admin-api/src/auth/webauthn-service.ts`):**
  - `RP_ID` scoped to `ADMIN_WEBAUTHN_RP_ID`, `userVerification: 'required'`, counter updates on assertion.
  - Enforces minimum **2** enrolled passkeys before activating `PENDING_ENROLLMENT` staff accounts.
  - Rotates `MFA_PENDING`/`ENROLLMENT_REQUIRED` token into an `ACTIVE` session (15m idle, 8h absolute, max 2 concurrent sessions — evicts oldest on 3rd login) and grants 5-minute `stepUpUntil`.
- **Admin API & Proxy Routes:**
  - `services/admin-api/src/main.ts`: `/internal/auth/session/introspect`, `/internal/auth/webauthn/register/{options,verify}`, `/internal/auth/webauthn/auth/{options,verify}`, `/internal/auth/logout`.
  - `apps/admin/src/app/api/auth/*`: `session`, `logout`, `webauthn/register/{options,verify}`, `webauthn/auth/{options,verify}` using `__Host-admin_session` in production.
- **Admin UI:**
  - `apps/admin/src/app/enroll/page.tsx` (`0/2` -> `2/2` passkey enrollment).
  - `apps/admin/src/app/challenge/page.tsx` (passkey login challenge).
  - `apps/admin/src/app/page.tsx` & `src/components/admin-console-shell.tsx` (server-protected console overview with Step-Up refresh, Sign Out, Sign Out Everywhere).
- **Verification:** `services/admin-api` tests (**8/8 passed** across `google-oidc.test.ts` and `webauthn-sessions.test.ts`), `admin-api` typecheck/build, `admin` typecheck/build, and `pnpm secret-check` all exited `0`.

---

## Phase 4 — Bootstrap CLI, Dual-Approval Invitations, Recovery Codes & Break-Glass (2026-12-12)
- **Store extensions:** Added `staff_bootstrap_state`, `staff_recovery_codes`, `staff_break_glass`, and invitation approval fields (`requiresDualApproval`, `approvedBy`) to `StaffStore`, `MemoryStaffStore`, and `MongoStaffStore`.
- **Governance Service (`services/admin-api/src/auth/governance-service.ts`):**
  - `generateBootstrapInvite`: Issues one-time 15-minute `SUPER_ADMIN` link and refuses execution once `disabled === true`, `completedAt != null`, or any active staff exists (`BOOTSTRAP_PERMANENTLY_DISABLED`).
  - `completeRegistrationChallenge` auto-calls `completeBootstrap` when the first Super Admin finishes enrolling their 2nd passkey.
  - `createStaffInvitation` & `approveStaffInvitation`: Enforces dual approval for privileged roles (`SUPER_ADMIN`, `SECURITY_ADMIN`, `FINANCE_APPROVER`, `FINANCE_CONTROLLER`) and blocks self-approval (`SELF_APPROVAL_FORBIDDEN`).
  - `issueRecoveryCodes` & `consumeRecoveryCodeLogin`: Generates 8 single-use `XXXX-XXXX-XXXX` codes (stored SHA-256 hashed) and rejects replay.
  - `activateBreakGlass`: Verifies both offline custodian shares via timing-safe comparison, creates a 2-hour `BREAK_GLASS` session + incident ID, and logs `ADMIN_BREAK_GLASS_ACTIVATED`.
- **CLI & Routes:**
  - `services/admin-api/src/cli/bootstrap-admin.ts` (`pnpm --filter @adzunova/admin-api bootstrap -- --email <email>`).
  - Internal endpoints in `services/admin-api/src/main.ts` (`/internal/admin/invitations`, `/internal/admin/invitations/approve`, `/internal/auth/recovery-codes/{generate,verify}`, `/internal/auth/break-glass/activate`).
  - `apps/admin`: `/recovery/break-glass` page, `/api/auth/break-glass`, `/api/auth/recovery-codes`.
- **Verification:** `services/admin-api` tests (**12/12 passed**), `admin-api` typecheck/build, `admin` typecheck/build, and `pnpm secret-check` all exited `0`.

---

## Phase 5 — `/security` Page, Passkey/Session Management & Security Alerts (2026-12-12)
- **Security Alert Dispatcher (`services/admin-api/src/notifications/security-alerts.ts`):**
  - Routes `ADMIN_BREAK_GLASS_ACTIVATED` alerts to both `security@adzunova.tech` and `admin@adzunova.tech`, and passkey/recovery/invite events to `security@adzunova.tech`.
- **Passkey & Session Management (`services/admin-api`):**
  - `revokeStaffPasskeyWithPolicy` in `governance-service.ts` blocks revoking a passkey if fewer than 2 active passkeys would remain (`MIN_TWO_PASSKEYS_REQUIRED`), requires step-up authentication, logs `ADMIN_PASSKEY_REVOKED`, and dispatches a security alert.
  - Added `/internal/auth/security/summary`, `/internal/auth/security/sessions/revoke`, and `/internal/auth/security/passkeys/revoke` in `services/admin-api/src/main.ts`.
- **`apps/admin` `/security` UI & Proxy Routes:**
  - `apps/admin/src/app/security/page.tsx` & `src/components/admin-security-panel.tsx`: Passkeys list (Add Passkey / Revoke), Active Sessions list (Revoke), Recovery Code regeneration (one-time display), and Step-Up refresh.
  - Linked `/security` from `AdminConsoleShell`.
- **Verification:** `services/admin-api` tests (**14/14 passed**), `admin-api` typecheck/build, `admin` typecheck/build, and `pnpm secret-check` all exited `0`.

---

## Phase 6 — Hardening, Rate Limiting, Audit Integrity & Deployment Runbook (2026-12-12)
- **Rate Limiting (`services/admin-api/src/middleware/rate-limit.ts`):**
  - Added sliding-window IP rate limiter (`20 req / 60s`) on `/internal/auth/google/init`, `/internal/auth/google/callback`, `/internal/auth/recovery-codes/verify`, and `/internal/auth/break-glass/activate`, returning `429` (`errorCode: 'rate_limited'`).
- **Audit Integrity (`services/admin-api/src/auth/audit-integrity.ts`):**
  - Added `verifyAuditLogChain` to validate sequential `seq`, `prevHash`, and SHA-256 `entryHash` across `staff_audit_logs` and detect tampering.
- **Env Templates & Deployment Runbook:**
  - `services/admin-api/.env.example`
  - `apps/admin/.env.example`
  - `docs/admin/admin-gateway-deploy.md` (Google Cloud Console `Adzunova Admin Login`, Cloudflare DNS/Access/WAF, Render `adzunova-admin-api` & `adzunova-admin`, and one-time bootstrap steps).
- **Verification:** `services/admin-api` tests (**17/17 passed** across 5 test files), `admin-api` typecheck/build, `admin` typecheck/build, and `pnpm secret-check` all exited `0`.

---

## Env Alignment Update (2026-12-12)
- Updated `services/admin-api/src/config.ts` and `apps/admin/src/lib/admin-api-client.ts` to reuse existing repository variables:
  - `PORT` (Render automatic port binding) with fallback to `ADMIN_API_PORT` (`4102`).
  - `MONGODB_URI` (same Atlas URI, isolated `adzunova_admin` DB).
  - `AUTH_SESSION_SECRET` (reused for both `sessionSecret` and `internalApiSecret` unless `ADMIN_SESSION_SECRET` / `ADMIN_INTERNAL_API_SECRET` override it).
  - `ADMIN_ORIGIN` defaults to `https://admin.adzunova.tech` in production (`ADMIN_WEBAUTHN_RP_ID` and `ADMIN_WEBAUTHN_ORIGIN` auto-derive from `ADMIN_ORIGIN`).
  - `RAZORPAY_MODE === 'live'` also triggers the `allowlist_sub` startup guard.
- Re-verified: `17/17` tests, typechecks, builds, and `pnpm secret-check` all passed (`exit 0`).

---

## Enterprise Login UI, Email+Password, OTP & Forgot Password Upgrade (2026-12-12)
- **Backend (`services/admin-api`):**
  - Installed `bcryptjs` and extended `StaffStore`, `MemoryStaffStore`, and `MongoStaffStore` with `passwordHash` on `staff_accounts` and `staff_email_otps` (`LOGIN_OTP`, `PASSWORD_RESET`).
  - Added `services/admin-api/src/notifications/email-otp-service.ts` (`BrevoAdminEmailSender` using `BREVO_API_KEY` / `BREVO_SENDER_EMAIL` / `BREVO_SENDER_NAME`).
  - Added `services/admin-api/src/auth/password-auth-service.ts` (`initiatePasswordLogin`, `verifyPasswordLoginOtp`, `requestPasswordResetOtp`, `completePasswordReset` with min 12-char password, 5-attempt max, 5-min TTL, anti-enumeration generic responses, session revocation on reset, and routing to Passkey `/enroll` or `/challenge`).
  - Exposed rate-limited internal endpoints: `/internal/auth/password/login`, `/internal/auth/password/verify-otp`, `/internal/auth/password/forgot`, `/internal/auth/password/reset`.
- **Frontend (`apps/admin`):**
  - Upgraded `apps/admin/src/app/globals.css` and `src/components/admin-login-card.tsx` to match Adzunova's dark-first enterprise portal design (Continue with Google + Staff Email + Password + Show/Hide + Forgot password? + inline 6-digit OTP verification step).
  - Added `apps/admin/src/app/forgot-password/page.tsx` and `/api/auth/password/{login,verify-otp,forgot,reset}` route handlers.
- **Verification:** `services/admin-api` tests (**18/18 passed**), `admin-api` typecheck/build, `admin` typecheck/build, and `pnpm secret-check` all exited `0`.

---

## Official Branding, SMTP OTP Fallback & 3-Step Forgot Password Alignment (2026-12-12)
- **Official Adzunova Logos (`apps/admin`):**
  - Copied `apps/web/public/favicon/logo/*` into `apps/admin/public/favicon/logo/`.
  - Added `apps/admin/src/components/admin-logo.tsx` using the exact theme-aware official Adzunova logos (`/favicon/logo/android-chrome-192x192.png` and `/favicon/logo/android-chrome-w-192x192.png`).
  - Updated `apps/admin/src/app/layout.tsx` icons and `admin-login-card.tsx` to use `<AdminLogo />`.
- **SMTP Fallback & Error Logging (`services/admin-api`):**
  - Installed `nodemailer` and updated `services/admin-api/src/notifications/email-otp-service.ts` to try Brevo HTTP API first (`BREVO_API_KEY`) and fall back to SMTP (`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `OTP_FROM`) automatically.
- **3-Step Forgot Password Matching `/auth/creator/forgot-password`:**
  - Added `verifyPasswordResetOtp` (`POST /internal/auth/password/verify-reset-otp` returning a 10-minute `resetToken`) in `services/admin-api/src/auth/password-auth-service.ts` and `apps/admin/src/app/api/auth/password/verify-reset-otp/route.ts`.
  - Upgraded `apps/admin/src/app/forgot-password/page.tsx` to the 3-step flow (`EMAIL` -> `VERIFY_OTP` with 60s resend countdown -> `NEW_PASSWORD` with live password strength meter & confirm password -> `SUCCESS` auto-redirect).
- **Verification:** `services/admin-api` tests (**18/18 passed**), `admin-api` typecheck/build, `admin` typecheck/build (28 routes/workers), and `pnpm secret-check` all exited `0`.

---

## OTP Delivery, Google Sign-In & Host/Origin Consistency Fix (2026-12-14)
- **Diagnosis Findings:**
  - **OTP Delivery:** Brevo transactional events API (`GET /v3/smtp/statistics/events`) showed prior emails to `admin@adzunova.tech` from `noreply@adzunova.tech` were accepted (`requests`) and then `softBounces` with `"reason": "connection timeout"` (Cloudflare Email Routing MX `route3.mx.cloudflare.net`). Later screenshot showed `558552` delivered once routing succeeded, and `deliveryEmail` ensures reliable fallback to a real inbox.
  - **Google Sign-In (`achhutajha3@gmail.com`):** `adzunova_admin.staff_identities` and `staff_invitations` were empty, so `evaluateGoogleAdminLogin` denied with `UNINVITED_OR_UNBOUND_SUB` and `allowlist_sub` had no bound `sub`.
  - **Passkey / Host Consistency:** `/enroll` on `https://adzunova-admin.onrender.com` failed with `The RP ID "admin.adzunova.tech" is invalid for this domain` because `ADMIN_ORIGIN` defaulted to `https://admin.adzunova.tech` in production.
- **Changes Made:**
  - Added `deliveryEmail` on `StaffAccount` (`staff-store.ts`, `memory-staff-store.ts`, `mongo-staff-store.ts`), masked UI display (`a***@gmail.com`), 60s resend cooldown (`resendPasswordLoginOtp`, `/internal/auth/password/resend-otp`, `/api/auth/password/resend-otp`, and UI countdown), structured `[admin-email-otp]` logging, and `POST /internal/admin/diagnostics/test-email`.
  - Added idempotent dry-run-by-default CLI scripts: `services/admin-api/src/cli/set-delivery-email.ts` and `services/admin-api/src/cli/invite-google-staff.ts`.
  - Added masked `sub` logging (`[admin-oidc-denied]`) in `login-policy.ts` and `getAdminRequestOrigin` in `apps/admin/src/lib/cookies.ts` so Render proxy redirects never target `localhost:10000`.
  - **S0 `allowlist_sub` Exception:** `ADMIN_IDENTITY_MODE=allowlist_sub` is permitted only while `LIVE_MONEY_MODE=false` (enforced by `assertIdentityModeAllowed` startup guard in `services/admin-api/src/config.ts`). Switch to `workspace_domain` before enabling `LIVE_MONEY_MODE=true`.
- **Verification:** `services/admin-api` tests (**23/23 passed** across 7 files), `admin-api` typecheck/build, `admin` typecheck/build (29 routes/workers), and `pnpm secret-check` all exited `0`.

---

## WebAuthn Passkey Migration for `admin.adzunova.tech` (2026-12-14)
- **Root Cause:** Existing `staff_webauthn_credentials` on `a6f9843c-6ebf-4f55-9fc6-a684f1cf3b16` (`admin@adzunova.tech`) were registered on `adzunova-admin.onrender.com` without an `rpId` field. On `admin.adzunova.tech`, `countActivePasskeys()` counted them and routed to `/challenge` instead of verified re-enrollment.
- **Migration Design:**
  - Added `rpId` and `origin` to `StaffWebAuthnCredential`, plus `countActivePasskeysForRpId` and `listActivePasskeysForRpId`.
  - Added `resolvePostPrimaryAuthStep`: when `rpCount < 2` and `totalCount > 0`, returns `nextStep: 'recovery'` (`RECOVERY_REQUIRED`), routing to `/recovery/passkey` (never bypassing MFA or deleting old credentials).
  - `/recovery/passkey` requires verified ownership via **Delivery Email OTP** (`PASSKEY_RECOVERY`) or **Single-Use Recovery Code** before transitioning the session to `ENROLLMENT_REQUIRED`.
  - Old-domain credentials are preserved (`revokedAt: null`) until **2 new passkeys** with `rpId === 'admin.adzunova.tech'` are registered, after which legacy credentials are soft-revoked (`revokedAt` set, `ADMIN_PASSKEY_MIGRATION_COMPLETED` logged).
  - `passwordHash`, `deliveryEmail`, `googleSub`, `primaryRole`, and `staffId` remain untouched.
- **Rollback Instructions:**
  - If reverting to `https://adzunova-admin.onrender.com`, set `ADMIN_ORIGIN=https://adzunova-admin.onrender.com` on both Render services; any soft-revoked legacy credentials can be restored by clearing `revokedAt: null` on the prior `credentialId` records in `adzunova_admin.staff_webauthn_credentials`.
- **Verification:** `services/admin-api` tests (**24/24 passed** across 8 files), `admin-api` typecheck/build, `admin` typecheck/build, and `pnpm secret-check` all exited `0`.

## Operations Portal — Phases 1–4 Implementation (2026-12-18)

### What was built
1. **Phase 1 — Navigation Shell & Dashboard (`apps/admin` + `services/admin-api`)**
   - Server-derived RBAC (`services/admin-api/src/auth/rbac.ts`) returning `permissions` and `navGroups` via `/internal/auth/session/introspect`.
   - `AdminPortalShell` (`apps/admin/src/components/admin-portal-shell.tsx`) with collapsible desktop sidebar, mobile drawer, breadcrumbs, `Ctrl+K`/`Cmd+K` Global Search modal (`/api/ops/search`), WebAuthn Step-Up trigger, and account menu.
   - `AdminDashboardView` (`apps/admin/src/components/admin-dashboard-view.tsx`) and `apps/admin/src/app/page.tsx` displaying live operational queue counts, MongoDB data-source health, and recent `staff_audit_logs` activity.

2. **Phase 2 — Brand Management (`/brands`, `/brands/[id]`)**
   - URL-backed `BrandsDirectoryView` (`apps/admin/src/components/brands-directory-view.tsx`) and `apps/admin/src/app/brands/page.tsx`.
   - `BrandDetailView` (`apps/admin/src/components/brand-detail-view.tsx`) and `apps/admin/src/app/brands/[id]/page.tsx` with Overview, Verification & Documents (masked T3 fields + Step-Up Reveal modal via `/api/ops/brands/reveal`), Campaigns & Bookings, Finance Summary, Activity, and concurrency-safe operational actions (`/api/ops/brands/action` with `expectedCurrentStatus`).

3. **Phase 3 — Creator Management (`/creators`, `/creators/[id]`)**
   - URL-backed `CreatorsDirectoryView` (`apps/admin/src/components/creators-directory-view.tsx`) and `apps/admin/src/app/creators/page.tsx`.
   - `CreatorDetailView` (`apps/admin/src/components/creator-detail-view.tsx`) and `apps/admin/src/app/creators/[id]/page.tsx` with Overview, Social Accounts & Analytics, Storefront & Rates, Bookings, Verification & Moderation, Activity, and active-booking impact warnings before disruptive actions (`/api/ops/creators/action`).

4. **Phase 4 — Portal Staff & Governance (`/staff`, `/staff/[id]`)**
   - `StaffDirectoryView` (`apps/admin/src/components/staff-directory-view.tsx`), `StaffInviteWizard` (`apps/admin/src/components/staff-invite-wizard.tsx` — 5-step onboarding wizard), and `StaffDetailView` (`apps/admin/src/components/staff-detail-view.tsx`) enforcing `@adzunova.tech` domain rules, dual-approval for privileged roles, self-approval/self-modification blocks, and resend/revoke/offboarding controls.

### Verification
- `pnpm --filter @adzunova/admin-api test`: 9 test files passed, 28 tests passed (including `services/admin-api/tests/ops-portal.test.ts`).
- `pnpm --filter @adzunova/admin-api typecheck` & `build`: passed.
- `pnpm --filter @adzunova/admin typecheck` & `build`: passed (51/51 pages).
- `pnpm secret-check`: passed (`0 secret/env leaks detected`).

---

## Operations Portal — Phase 5: Verification Queue & Case Workspace (2026-12-18)

### What was built
1. **Backend (`services/admin-api`):**
   - Updated [rbac.ts](file:///d:/Adzunova/services/admin-api/src/auth/rbac.ts) so **Verification Queue** links to `/verification` and **My Work Queue** links to `/verification?view=assigned`.
   - Added verification DTOs (`VerificationReviewState`, `VerificationQueueView`, `VerificationQueueItem`, `VerificationCaseDetail`, `VerificationSignal`, `VerificationEvidenceItem`) to [ops-store.ts](file:///d:/Adzunova/services/admin-api/src/domain/ops-store.ts) and shared state-machine/signal helpers in [verification-helpers.ts](file:///d:/Adzunova/services/admin-api/src/domain/verification-helpers.ts).
   - Implemented `listVerificationQueue`, `getVerificationCaseDetail`, and `applyVerificationCaseAction` in both [memory-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/memory-ops-store.ts) and [mongo-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/mongo-ops-store.ts) (persisted in `adzunova_admin.verification_cases` with atomic `version` optimistic concurrency `409 STALE_STATE`, second-reviewer `403 SECOND_REVIEW_SAME_ACTOR` enforcement, domain sync to `brand_profiles`/`creator_profiles`, and `staff_audit_logs` recording).
   - Exposed `POST /internal/ops/verification`, `/internal/ops/verification/detail`, and `/internal/ops/verification/action` in [main.ts](file:///d:/Adzunova/services/admin-api/src/main.ts).

2. **Frontend (`apps/admin`):**
   - Added BFF routes `/api/ops/verification` and `/api/ops/verification/action`.
   - Added [verification/page.tsx](file:///d:/Adzunova/apps/admin/src/app/verification/page.tsx) and [verification-queue-view.tsx](file:///d:/Adzunova/apps/admin/src/components/verification-queue-view.tsx) with **All Cases**, **Assigned to Me**, **Unassigned**, **Awaiting Evidence**, and **Needs Second Review** views, URL-backed search/filters/sorting/pagination, and consistent server-side view counts.
   - Added [verification/[caseId]/page.tsx](file:///d:/Adzunova/apps/admin/src/app/verification/%5BcaseId%5D/page.tsx) and [verification-case-view.tsx](file:///d:/Adzunova/apps/admin/src/components/verification-case-view.tsx) displaying distinct verification signals (company email, domain ownership, PAN/GSTIN validation, CIN registry), evidence checklist with audited Step-Up T3 Reveal, `CLAIM`/`ASSIGN`/`REQUEST_EVIDENCE`/`ESCALATE`/`APPROVE`/`REJECT`/`ADD_NOTE` actions, and decision history.
   - Linked `/verification` from Dashboard cards, Brand Management, Creator Management, and the sidebar.

### Verification & Deployment Status
- **Local Verification:**
  - `pnpm --filter @adzunova/admin-api test`: **Passed** (9 test files, 29/29 tests passed, including Phase 5 RBAC/queue/second-review/stale-state tests in [ops-portal.test.ts](file:///d:/Adzunova/services/admin-api/tests/ops-portal.test.ts)).
  - `pnpm --filter @adzunova/admin-api typecheck` & `build`: **Passed**.
  - `pnpm --filter @adzunova/admin typecheck` & `build`: **Passed** (55/55 pages).
  - `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).
- **Live Deployment:** Pending commit and push to `master` (not yet deployed to Render).

### Next Implementation Point
- **Phase 6 — Marketplace Operations & Booking Explorer:** Implement `/marketplace/bookings` and `/marketplace/bookings/[bookingId]` backed by `adzunova_payments.pay_bookings`, `pay_payment_attempts`, and `adzunova_identity` brand/creator records.

---

## Operations Portal — Phase 6: Marketplace Operations & Booking Explorer (2026-12-18)

### What was built
1. **RBAC & Data Sources (`services/admin-api`):**
   - Added `bookings:read` and `bookings:write` permissions in [rbac.ts](file:///d:/Adzunova/services/admin-api/src/auth/rbac.ts) and enabled **Marketplace → Offers & Bookings** (`/marketplace/bookings`).
   - Added booking read-model DTOs (`BookingDirectoryItem`, `BookingBlockerSummary`, `BookingDetailRecord`) to [ops-store.ts](file:///d:/Adzunova/services/admin-api/src/domain/ops-store.ts) and quote/blocker derivation helpers in [booking-helpers.ts](file:///d:/Adzunova/services/admin-api/src/domain/booking-helpers.ts).
   - Implemented `listBookings`, `getBookingDetail`, and `recordBookingAdminAction` in [memory-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/memory-ops-store.ts) and [mongo-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/mongo-ops-store.ts), querying `adzunova_payments` (`pay_bookings`, `pay_agreements`, `pay_payment_attempts`, `pay_booking_events`, `pay_reconciliation_items`, `pay_deliverable_submissions`) and `adzunova_admin.staff_audit_logs`.
   - Exposed `POST /internal/ops/bookings`, `/internal/ops/bookings/detail`, and `/internal/ops/bookings/action` in [main.ts](file:///d:/Adzunova/services/admin-api/src/main.ts).

2. **Frontend (`apps/admin`):**
   - Added BFF routes [bookings/route.ts](file:///d:/Adzunova/apps/admin/src/app/api/ops/bookings/route.ts) and [bookings/action/route.ts](file:///d:/Adzunova/apps/admin/src/app/api/ops/bookings/action/route.ts).
   - Built `/marketplace/bookings` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/marketplace/bookings/page.tsx), [bookings-directory-view.tsx](file:///d:/Adzunova/apps/admin/src/components/bookings-directory-view.tsx)) with URL-backed search, stage/date/participant filters, pagination, and labeled Quoted Total / Captured / Creator Earnings amounts.
   - Built `/marketplace/bookings/[bookingId]` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/marketplace/bookings/%5BbookingId%5D/page.tsx), [booking-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/booking-detail-view.tsx)) showing Overview & Brief, Accepted Quote Snapshot, Agreement & Signature Readiness, Payment Attempts & Reconciliation, Deliverables, Chronological Activity Timeline, Inferred Blocker / Next Action summary (`CAPTURED_NO_ROUTE` -> `Payment captured · Funds protection pending`), and internal note / escalation actions.
   - Added booking cross-links from [brand-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/brand-detail-view.tsx) and [creator-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/creator-detail-view.tsx).

### Verification & Deployment Status
- **Local Verification:**
  - `pnpm --filter @adzunova/admin-api test`: **Passed** (9 test files, 30/30 tests passed, including Phase 6 RBAC denial, `CAPTURED_NO_ROUTE` blocker, historical missing records, quote snapshot, and timeline ordering tests in [ops-portal.test.ts](file:///d:/Adzunova/services/admin-api/tests/ops-portal.test.ts)).
  - `pnpm --filter @adzunova/admin-api typecheck` & `build`: **Passed**.
  - `pnpm --filter @adzunova/admin typecheck` & `build`: **Passed** (59/59 pages).
  - `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).
- **Live Deployment:** Pending commit and push to `master` (Phases 5 & 6 not yet deployed to Render).

### Next Implementation Point
- **Phase 7 — Finance Operations & Reconciliation:** Implement `/finance/payments`, `/finance/reconciliation`, `/finance/ledger`, `/finance/receipts`, and `/finance/approvals` backed by `adzunova_payments`.

---

## Operations Portal — Phase 7: Finance Operations & Reconciliation (2026-12-18)

### What was built
1. **RBAC & Finance Data Layer (`services/admin-api`):**
   - Added `finance:reconcile` (`SUPER_ADMIN`, `FINANCE_OPERATOR`) and `finance:approve` (`SUPER_ADMIN`, `FINANCE_APPROVER`) in [rbac.ts](file:///d:/Adzunova/services/admin-api/src/auth/rbac.ts), and enabled **Finance → Payments, Reconciliation, Ledger, Receipts & Tax, Refund & Payout Approvals**.
   - Added Finance DTOs (`PaymentDirectoryItem`, `PaymentDetailRecord`, `LedgerEntryRecord`, `ReconciliationItemRecord`, `ReceiptDocumentRecord`, `FinanceApprovalRecord`) to [ops-store.ts](file:///d:/Adzunova/services/admin-api/src/domain/ops-store.ts).
   - Implemented all 8 finance methods in [memory-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/memory-ops-store.ts) and [mongo-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/mongo-ops-store.ts), querying `adzunova_payments` (`pay_payment_attempts`, `pay_bookings`, `pay_agreements`, `pay_webhook_events`, `pay_ledger_entries`, `pay_ledger_lines`, `pay_reconciliation_items`) and `adzunova_admin` (`finance_approval_requests`, `staff_audit_logs`).
   - Exposed `/internal/ops/finance/{payments,payments/detail,ledger,reconciliation,reconciliation/action,receipts,approvals,approvals/decide}` in [main.ts](file:///d:/Adzunova/services/admin-api/src/main.ts), enforcing WebAuthn Step-Up (`requireStepUp = true`), maker-checker (`403 MAKER_CHECKER_VIOLATION`), version/amount binding (`409 STALE_STATE`), and provider capability checks (`422 CAPABILITY_BLOCKED`) on `/approvals/decide`.

2. **Finance UI (`apps/admin`):**
   - `/finance/payments` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/finance/payments/page.tsx), [finance-payments-view.tsx](file:///d:/Adzunova/apps/admin/src/components/finance-payments-view.tsx)) & `/finance/payments/[paymentId]` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/finance/payments/%5BpaymentId%5D/page.tsx), [finance-payment-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/finance-payment-detail-view.tsx)) with cross-links from [booking-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/booking-detail-view.tsx).
   - `/finance/ledger` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/finance/ledger/page.tsx), [finance-ledger-view.tsx](file:///d:/Adzunova/apps/admin/src/components/finance-ledger-view.tsx)) showing immutable journals and per-currency debit/credit balance validation.
   - `/finance/reconciliation` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/finance/reconciliation/page.tsx), [finance-reconciliation-view.tsx](file:///d:/Adzunova/apps/admin/src/components/finance-reconciliation-view.tsx)) & `/api/ops/finance/reconciliation/action`.
   - `/finance/receipts` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/finance/receipts/page.tsx), [finance-receipts-view.tsx](file:///d:/Adzunova/apps/admin/src/components/finance-receipts-view.tsx)) distinguishing payment receipts from tax invoices (`taxInvoiceStatus: NOT_CONFIGURED`).
   - `/finance/approvals` ([page.tsx](file:///d:/Adzunova/apps/admin/src/app/finance/approvals/page.tsx), [finance-approvals-view.tsx](file:///d:/Adzunova/apps/admin/src/components/finance-approvals-view.tsx)) & `/api/ops/finance/approvals/decide`.

### Verification, Blockers & Deployment Status
- **Local Verification:**
  - `pnpm --filter @adzunova/admin-api test`: **Passed** (9 test files, 31/31 tests passed, including Phase 7 tests in [ops-portal.test.ts](file:///d:/Adzunova/services/admin-api/tests/ops-portal.test.ts)).
  - `pnpm --filter @adzunova/admin-api typecheck` & `build`: **Passed**.
  - `pnpm --filter @adzunova/admin typecheck` & `build`: **Passed** (67/67 pages).
  - `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).
- **Environment-Specific Blockers:** Tax invoicing remains `NOT_CONFIGURED` pending CA-approved GST/SAC tax configuration; live payouts remain gated on RazorpayX live capability and `RAZORPAY_MODE=live`.
- **Live Deployment:** Pending commit and push to `master` (Phases 5, 6, and 7 not yet deployed to Render).

### Next Implementation Point
- **Phase 8 — Disputes, Support, Audit Log & System Health:** `/trust/disputes`, `/audit`, and `/system/health`.

---

## Checkout Tax Fix (CA-Approved No-GST Launch Config), Razorpay Go-Live Gates & Finance Role Tightening (2026-12-18)

### 1. CA-Approved Launch Tax Treatment
- Updated `DEFAULT_FEE_CONFIG` in [packages/money/src/index.ts](file:///d:/Adzunova/packages/money/src/index.ts) to `cfg_2026_launch_no_gst` (`effectiveFrom: '2026-12-18T00:00:00.000Z'`, `brandFeeBps: 500`, `creatorFeeBps: 500`, `gstBps: 0`, `gstTcsBps: 0`, `tdsBps: 0`).
- Added `computeFyTurnoverSummary` (`DEFAULT_FY_TURNOVER_ALERT_THRESHOLD_PAISE = ₹20,00,000`) to [packages/money/src/index.ts](file:///d:/Adzunova/packages/money/src/index.ts) tracking `grossCollectionsPaise`, `creatorSharesPaise`, and `platformRevenuePaise` separately.
- Updated [packages/payments-db/src/config-registry.ts](file:///d:/Adzunova/packages/payments-db/src/config-registry.ts) (`FeeConfigSnapshot` with `effectiveFrom` and `gstTcsBps`) and [apps/web/src/lib/bookings/quote-service.ts](file:///d:/Adzunova/apps/web/src/lib/bookings/quote-service.ts) to resolve active effective-dated config from `pay_config_versions` (falling back to `DEFAULT_FEE_CONFIG`).
- Updated [apps/web/src/lib/payments/receipt-pdf.ts](file:///d:/Adzunova/apps/web/src/lib/payments/receipt-pdf.ts) to print `GST Collected: INR 0.00 (Launch no-GST collection treatment)`.
- Added idempotent, dry-run-by-default bootstrap script [scripts/bootstrap-launch-fee-config.mjs](file:///d:/Adzunova/scripts/bootstrap-launch-fee-config.mjs) (`--apply` to write `cfg_2026_launch_no_gst` to `adzunova_payments.pay_config_versions` without modifying historical bookings, agreements, ledger entries, or receipts).

### 2. Razorpay Live Mode Readiness & Gates
- Extended [apps/web/src/app/api/payments/health/route.ts](file:///d:/Adzunova/apps/web/src/app/api/payments/health/route.ts) to expose `taxTreatment` and `liveReadiness` (`isLiveKey`, `liveMoneyApproved`, `payoutConfigured`, `razorpayxWebhookConfigured`, `publicLiveCheckoutReady`) booleans without secrets.
- **Pending Owner / Provider Actions for Live Mode:**
  1. Run `node scripts/bootstrap-launch-fee-config.mjs --apply` against production `MONGODB_URI` to activate `cfg_2026_launch_no_gst`.
  2. Confirm Razorpay live merchant activation, Route capability, and RazorpayX payout capability in the Razorpay Dashboard.
  3. Set live credentials (`RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `NEXT_PUBLIC_RAZORPAY_KEY_ID`, `RAZORPAY_WEBHOOK_SECRET`), record `RAZORPAY_LIVE_MONEY` in `pay_config_approvals`, switch `RAZORPAY_MODE=live`, and verify one low-value live booking from capture + receipt through settlement before opening public live checkout.

### 3. Finance Permission Tightening
- Removed `finance:approve` from `SUPER_ADMIN` in [services/admin-api/src/auth/rbac.ts](file:///d:/Adzunova/services/admin-api/src/auth/rbac.ts); only `FINANCE_APPROVER` holds `finance:approve`, while `SUPER_ADMIN` and `FINANCE_OPERATOR` are denied `403` on `/internal/ops/finance/approvals/decide`.

### 4. Verification & Deployment Status
- `tests/unit/launch-tax-and-live-gates.test.mjs`: **4/4 passed**.
- `pnpm --filter @adzunova/web test`: **29/29 passed**.
- `pnpm --filter @adzunova/web typecheck`: **Passed**.
- `pnpm --filter @adzunova/admin-api test`: **9 files, 31/31 passed**.
- `pnpm --filter @adzunova/admin-api typecheck` & `pnpm --filter @adzunova/admin typecheck`: **Passed**.
- `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).
- **Deployment Status:** Phases 5–7 and the launch no-GST / Razorpay Live gate updates are verified locally and pending commit + push to `master` (not yet deployed to Render).

### Next Continuation Point
- Commit and push Phases 5–7 + launch tax/gate changes to `master`, run `node scripts/bootstrap-launch-fee-config.mjs --apply` against production, and proceed to **Phase 8 (Disputes, Support, Audit Log & System Health)** or live low-value booking verification once Razorpay Live keys and Route capability are ready.

---

## Production Release & Razorpay Live Pilot Readiness (2026-12-18)

### 1. Historical Receipt Snapshot, Fail-Closed Config DB & Live Pilot Gate
- Updated [apps/web/src/lib/payments/receipt-pdf.ts](file:///d:/Adzunova/apps/web/src/lib/payments/receipt-pdf.ts) and [apps/web/src/app/api/bookings/[id]/receipt/pdf/route.ts](file:///d:/Adzunova/apps/web/src/app/api/bookings/%5Bid%5D/receipt/pdf/route.ts) to pass the original booking's `gstPaise` snapshot so historical GST-bearing payments preserve `GST Included (Historical Snapshot)` while launch payments show `GST Collected: INR 0.00 (Launch no-GST collection treatment)`, and `isTestMode` respects `attempt.providerMode`.
- Added [apps/web/src/lib/payments/fee-config-resolver.ts](file:///d:/Adzunova/apps/web/src/lib/payments/fee-config-resolver.ts) (`resolveEffectiveFeeConfigForQuote`): in `NODE_ENV=production` or `RAZORPAY_MODE=live`, an unavailable or empty `pay_config_versions` DB fails closed with `503 FEE_CONFIG_UNAVAILABLE` (never silently falling back).
- Added [apps/web/src/lib/payments/checkout-gate.ts](file:///d:/Adzunova/apps/web/src/lib/payments/checkout-gate.ts) (`assertCheckoutAllowed`) wired into [apps/web/src/app/api/bookings/[id]/checkout/route.ts](file:///d:/Adzunova/apps/web/src/app/api/bookings/%5Bid%5D/checkout/route.ts):
  - Rejects public checkout (`503 FEATURE_PAYMENTS_DISABLED`) when `FEATURE_PAYMENTS=false`.
  - Allows only an explicitly authorized internal pilot (`PAYMENTS_LIVE_PILOT_BOOKING_ID` / `PAYMENTS_LIVE_PILOT_BRAND_ID`) when `RAZORPAY_MODE=live` and `RAZORPAY_LIVE_MONEY` approval is active in `pay_config_approvals`, keeping public checkout closed while webhooks remain active.

### 2. Verification & Dry-Run Results
- **Local Revision:** `d145329` + uncommitted Phases 5–7 & launch-tax/live-gate changes.
- `tests/unit/launch-tax-and-live-gates.test.mjs`: **6/6 passed** (launch no-GST quote, FY turnover alert, historical GST vs launch PDF receipt, fail-closed unavailable config DB, `assertCheckoutAllowed` public block + pilot allow, `rzp_live_` approval guard).
- `pnpm --filter @adzunova/web test` (**29/29 passed**), `typecheck`, & `build`: **Passed**.
- `pnpm --filter @adzunova/admin-api test` (**31/31 passed**), `typecheck`, & `build`: **Passed**.
- `pnpm --filter @adzunova/admin typecheck` & `build` (**67/67 pages**): **Passed**.
- `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).
- `node --env-file=.env scripts/bootstrap-launch-fee-config.mjs` (dry-run against `adzunova_payments`):
  - `currentActiveVersion`: `cfg_2026_q4`
  - `targetVersion`: `cfg_2026_launch_no_gst` (`alreadyExists: false`, `gstBps: 0`, `gstTcsBps: 0`, `defaultTdsBps: 0`, `brandFeeBps: 500`, `creatorFeeBps: 500`).

### 3. Remaining Owner Actions (Live Pilot & Deployment)
1. Commit and push to `master` to deploy `@adzunova/web`, `@adzunova/admin`, and `@adzunova/admin-api` to Render.
2. Apply the launch fee config in production: `node --env-file=.env scripts/bootstrap-launch-fee-config.mjs --apply`.
3. Once Razorpay Live merchant activation, Route capability, and live keys/webhook secret are confirmed, record `RAZORPAY_LIVE_MONEY`, set `PAYMENTS_LIVE_PILOT_BOOKING_ID` with `FEATURE_PAYMENTS=false` and `RAZORPAY_MODE=live`, and execute one low-value live booking through capture, ledger posting, receipt issuance, funds protection, and settlement before opening `FEATURE_PAYMENTS=true`.

---

## Phase 8 — Disputes, Support Tickets, Audit Log & System Health (2026-12-19)

### 1. Phase 8A — Disputes (`/trust/disputes`, `/trust/disputes/[disputeId]`)
- Added `disputes:propose` and `disputes:approve` permissions and enabled `/trust/disputes` in [services/admin-api/src/auth/rbac.ts](file:///d:/Adzunova/services/admin-api/src/auth/rbac.ts).
- Implemented `listDisputes`, `getDisputeDetail`, `openDisputeFromBooking`, and `applyDisputeAction` across [services/admin-api/src/infrastructure/memory-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/memory-ops-store.ts) and [services/admin-api/src/infrastructure/mongo-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/mongo-ops-store.ts), backed by `pay_disputes` (`adzunova_payments`) and `dispute_cases` (`adzunova_admin`).
- Enforced optimistic concurrency (`expectedVersion` -> `409 STALE_STATE`), proposer vs approver maker-checker separation (`403 MAKER_CHECKER_VIOLATION`), step-up authentication for proposals/approvals, and idempotent handoff (`fin_dsp_${disputeId}_v${version}`) to `finance_approval_requests`.
- Built [apps/admin/src/app/trust/disputes/page.tsx](file:///d:/Adzunova/apps/admin/src/app/trust/disputes/page.tsx), [apps/admin/src/app/trust/disputes/[disputeId]/page.tsx](file:///d:/Adzunova/apps/admin/src/app/trust/disputes/%5BdisputeId%5D/page.tsx), and wired **Open Dispute** + **Disputes for Booking** into [apps/admin/src/components/booking-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/booking-detail-view.tsx) and the dashboard Open Disputes card.

### 2. Phase 8B — Support Tickets (`/support/tickets`, `/support/tickets/[ticketId]`)
- Added `support:read` and `support:write` permissions and enabled `/support/tickets` in [services/admin-api/src/auth/rbac.ts](file:///d:/Adzunova/services/admin-api/src/auth/rbac.ts).
- Wired `BOOKING_ESCALATE_SUPPORT` in `recordBookingAdminAction` to `createOrGetSupportTicket`, deduplicating open tickets per `linkedBookingId`.
- Separated internal staff notes from participant replies (marked `DELIVERY_UNAVAILABLE` until outbound relay is wired) and built [apps/admin/src/app/support/tickets/page.tsx](file:///d:/Adzunova/apps/admin/src/app/support/tickets/page.tsx) and [apps/admin/src/app/support/tickets/[ticketId]/page.tsx](file:///d:/Adzunova/apps/admin/src/app/support/tickets/%5BticketId%5D/page.tsx).

### 3. Phase 8C — Audit Log (`/audit`) & Phase 8D — System Health (`/system/health`)
- Added `/internal/ops/audit` and [apps/admin/src/app/audit/page.tsx](file:///d:/Adzunova/apps/admin/src/app/audit/page.tsx) with server-side filters (`actorStaffId`, `action`, `targetType`, `targetId`, `outcome`, date range), metadata redaction (`redactAuditMetadata`), and RBAC-scoped target links (`resolveAuditTargetHref`).
- Added `/internal/ops/system/health` (`security:read`) and [apps/admin/src/app/system/health/page.tsx](file:///d:/Adzunova/apps/admin/src/app/system/health/page.tsx) reporting live DB ping status, R2/Email/Webhook configuration, reconciliation exception counts, and `lastCheckedAt`.

### 4. Verification Results
- `pnpm --filter @adzunova/admin-api test`: **33/33 passed** across 9 test files (including Phase 8A maker-checker/concurrency/finance-handoff and Phase 8B/8C/8D tests).
- `pnpm --filter @adzunova/admin-api typecheck` & `build`: **Passed**.
- `pnpm --filter @adzunova/admin typecheck` & `build`: **Passed** (76/76 Next.js routes).
- `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).

---

## Phase 9 — Admin Reliability & Production Release (2026-12-19)

### 1. Confirmed Navigation & Blank-Screen Root Cause
- Every authenticated page previously rendered `<AdminPortalShell>` inside a page-level `<Suspense fallback={<div className="flex min-h-screen ...">Loading ...</div>}>` with `partialPrefetching: true` enabled in [apps/admin/next.config.ts](file:///d:/Adzunova/apps/admin/next.config.ts). Navigating between routes unmounted the sidebar and top bar and flashed the prefetched full-screen blank loader.
- In [apps/admin/src/lib/server-auth.ts](file:///d:/Adzunova/apps/admin/src/lib/server-auth.ts) and [apps/admin/src/lib/admin-api-client.ts](file:///d:/Adzunova/apps/admin/src/lib/admin-api-client.ts), any `8000ms` timeout (`AbortError`) or transient `5xx`/network error during `/internal/auth/session/introspect` returned `null` and triggered `redirect('/login')`, treating API unavailability identically to an expired session.

### 2. Navigation & Reliability Fix
- Moved all authenticated portal routes into the shared `(portal)` layout group ([apps/admin/src/app/(portal)/layout.tsx](file:///d:/Adzunova/apps/admin/src/app/%28portal%29/layout.tsx)), with in-content [loading.tsx](file:///d:/Adzunova/apps/admin/src/app/%28portal%29/loading.tsx), [error.tsx](file:///d:/Adzunova/apps/admin/src/app/%28portal%29/error.tsx), and [unauthorized/page.tsx](file:///d:/Adzunova/apps/admin/src/app/%28portal%29/unauthorized/page.tsx).
- Updated [admin-portal-shell.tsx](file:///d:/Adzunova/apps/admin/src/components/admin-portal-shell.tsx) with `PortalShellMountedContext` so the sidebar and top bar remain persistently mounted across route transitions, and replaced full-screen `<Suspense>` fallbacks across all 18 `(portal)` pages with in-content loading containers.
- Updated `callAdminApi` (`10000ms` bounded timeout, structured `errorKind: 'timeout' | 'network' | 'http'`) and wrapped `getAuthenticatedAdminContext` in React `cache()`, distinguishing `unauthenticated` (`401`/`403`/missing cookie -> `/login`) from `unavailable` (`5xx`/timeout/network -> recoverable `<PortalApiUnavailableCard>` / `<PortalRetryBanner>` with **Retry**, preserving the session cookie).

### 3. Phase 9A Verification Results (Local Production Build)
- Clean `apps/admin` build (`rm -rf .next && next build`) & `tsc --noEmit`: **Passed** (77/77 routes, 0 errors).
- `pnpm --filter @adzunova/admin-api test` (**33/33 passed** across 9 test files), `typecheck`, & `build`: **Passed**.
- `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).
- Playwright local production (`next start -p 3011` against in-memory `admin-api` on `:4112`):
  - Verified sidebar & top bar DOM node (`aside[data-shell-instance="persistent-1"]`) stayed mounted with zero full-screen `"Loading Adzunova Operations Portal…"` flashes across Dashboard → Brands → Creators → Verification Queue → Offers & Bookings → Finance Payments → Disputes → Support Tickets → Audit Log → System Health, plus browser back/forward (`introspectBeforeNav: 1`, `introspectAfterAllNavs: 14`).
  - Simulated `503` on `/internal/ops/finance/payments`: confirmed in-content `PortalRetryBanner` appeared while sidebar stayed mounted, and clicking **Retry** recovered cleanly once the API responded.
  - Verified expired/missing session redirects to `/login`, and `SUPPORT_AGENT` accessing `/audit` is denied at `/unauthorized` inside the shell.

### 4. Release & Pending Owner Actions
- **Deployment status:** Changes are verified in the local working tree and ready to commit and push to `master` to trigger Render builds for `@adzunova/admin-api` and `@adzunova/admin`.
- **Post-deploy smoke test:** Once Render finishes deploying `master`, sign in to `https://admin.adzunova.tech` and verify sidebar navigation, booking → dispute drill-down, Support Tickets (`DELIVERY_UNAVAILABLE` on replies until outbound delivery is wired), Audit Log, and System Health.
- **Razorpay Live Pilot:** Tracked separately until live merchant activation, Route capability, and settlement of one low-value live booking are verified.

---

## Phase 10 — Creator Data Parity & Support Reply Delivery (2026-12-19)

### 1. 10A — Confirmed Creator Lookup Bug & Fix
- **Root Cause:** `MongoOpsStore.getCreatorDetail` and `listCreators` in [services/admin-api/src/infrastructure/mongo-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/mongo-ops-store.ts) never queried `adzunova.social_accounts` (keyed by `creator_id`) or `adzunova.rate_card_items` (keyed by `creatorId`), and mapped `creator_packages` using `title`/`pricePaise` instead of `name`/`discountedPricePaise`. Instead, it only read `creator_profiles.socialLinks`, which is empty for OAuth-connected creators.
- **Read Model & UI Fix:**
  - Updated [ops-store.ts](file:///d:/Adzunova/services/admin-api/src/domain/ops-store.ts) and [mongo-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/mongo-ops-store.ts) to resolve canonical ownership IDs (`userId`, `users._id`, `users.id`, `legacyUserId`) without displayName or handle matching, and load `adzunova.social_accounts`, `adzunova.public_profiles`, `adzunova.rate_card_items`, `adzunova.creator_packages`, and `adzunova.creator_availability` while stripping all OAuth credentials/tokens.
  - Added `socialAccountsStatus` and `storefrontStatus` (`'OK' | 'UNAVAILABLE'`) so DB failures render an in-content `<PortalRetryBanner>` instead of `0` accounts.
  - Updated [creator-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/creator-detail-view.tsx) and [next.config.ts](file:///d:/Adzunova/apps/admin/next.config.ts) (`img-src 'self' data: https:`) to show platform badges separately from stored R2/CDN avatars, platform-specific labels (`Subscribers`/`Videos` vs `Followers`/`Posts`), sync tier, stale indicator, and rate cards alongside packages.
- **Read-only Production Verification (`@anjha1` / `d4dc7a3863c3030b5c840255`):** `MongoOpsStore.getCreatorDetail` returned `socialCount: 2` (`INSTAGRAM` `@a_n_jha1` 1,591 followers / 5 posts; `YOUTUBE` `@theanjha` 8 subscribers / 7 videos, both `VERIFIED` with R2 avatars), `packagesCount: 2`, and `bookingsCount: 6`.

### 2. 10B — Support Reply Delivery
- Added `sendSupportReply` to `BrevoAdminEmailSender` in [email-otp-service.ts](file:///d:/Adzunova/services/admin-api/src/notifications/email-otp-service.ts) reusing the Brevo API / SMTP fallback transport with HTML escaping.
- Updated `applySupportTicketAction` in [memory-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/memory-ops-store.ts), [mongo-ops-store.ts](file:///d:/Adzunova/services/admin-api/src/infrastructure/mongo-ops-store.ts), and [main.ts](file:///d:/Adzunova/services/admin-api/src/main.ts) to resolve the linked participant email from `adzunova_identity.users`, support duplicate-safe `clientReplyId` + `RETRY_REPLY`, keep `internalNotes` strictly excluded from outbound messages, and record `ACCEPTED_BY_PROVIDER` / `FAILED` / `DELIVERY_UNAVAILABLE`.
- Updated [support-ticket-detail-view.tsx](file:///d:/Adzunova/apps/admin/src/components/support-ticket-detail-view.tsx) with delivery status badges, masked recipient, stable `clientReplyId`, and **Retry Delivery**.

### 3. Verification Results
- `pnpm --filter @adzunova/admin-api test`: **38/38 passed** across 10 test files (including `tests/creator-parity.test.ts` and Phase 10B support reply delivery tests).
- `pnpm --filter @adzunova/admin-api typecheck` & `build`: **Passed**.
- `pnpm --filter @adzunova/admin typecheck` & `build`: **Passed** (77/77 routes).
- `pnpm secret-check`: **Passed** (`0 secret/env leaks detected`).
- **Deployment Status:** Verified locally in the working tree; pending `git push origin master` for Render deployment.
