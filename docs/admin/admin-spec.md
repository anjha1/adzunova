# ADZUNOVA — Admin Operations Console & Super Admin Gateway Specification

> Status: Phase 0 baseline documented for `apps/admin` (`admin.adzunova.tech`) and `services/admin-api`.

## 1. Core Design Decisions
- **Full Visibility with Audited Reveal:** Super Admin can search and inspect headers/statuses (T1) of platform records, while sensitive T3 fields (PAN, bank details, KYC files, signed agreements, message bodies) are masked by default and require an audited, time-boxed (15-minute) Reveal with a mandatory reason and linked case/ticket.
- **No Human Access to Secrets (T4):** API keys, webhook secrets, signing keys, encryption keys, and OTP seeds are never visible to any human role.
- **Immutable Logs & Separation of Duties:** No role (including Super Admin) can edit or delete audit-log entries, ledger entries, or sealed agreements, approve a money movement they requested (maker-checker), or self-assign privileged roles.
- **Isolated Staff Directory & Origin:** Staff identities live in a dedicated `staff` schema, completely separate from customer `adzunova_identity` records, served only on `admin.adzunova.tech` (`__Host-` cookies, strict CSP, `frame-ancestors 'none'`, `X-Robots-Tag: noindex, nofollow`).

## 2. Super Admin Login & Access Gateway Scope
- **Identity Modes (`ADMIN_IDENTITY_MODE`):**
  - `allowlist_sub` (stage S0 solo build/test only): invited Google accounts bound by stable Google `sub` ID + mandatory hardware-key passkey + Cloudflare Access. Startup guard refuses `allowlist_sub` once live-money mode or a second active staff account exists.
  - `workspace_domain` (target): invited Google accounts with verified `hd === "adzunova.tech"` (Google Workspace / Cloud Identity).
- **Authentication Flow:**
  - `/login` is the only public page on `admin.adzunova.tech`.
  - Google OIDC Authorization Code flow with PKCE (`S256`), `state`, `nonce`, and `prompt=select_account`; server verifies ID token signature via Google JWKS, `iss`, `aud`, `exp`, `iat`, `nonce`, `email_verified`, and `sub`.
  - Mandatory WebAuthn/Passkey second factor (minimum 2 enrolled authenticators before console access; `RP_ID` scoped to `admin.adzunova.tech`; UV required).
- **Sessions & Step-Up:**
  - Server-side sessions with `__Host-` cookies (`HttpOnly`, `Secure`, `Path=/`, no `Domain`), 15-minute idle / 8-hour absolute timeout for Super Admin, max 2 concurrent sessions, and 5-minute passkey step-up for privileged actions.
- **Bootstrap, Invitations, Recovery & Break-Glass:**
  - One-time CLI bootstrap link for the first Super Admin, permanently disabled in DB once passkey enrollment completes.
  - Second Super Admin requires invitation + dual approval for privileged roles.
  - Break-glass emergency path independent of Google (dual-custodian sealed credentials, 2-hour expiry, mandatory incident & alerts).
