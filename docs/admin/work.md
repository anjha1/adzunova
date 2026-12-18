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
