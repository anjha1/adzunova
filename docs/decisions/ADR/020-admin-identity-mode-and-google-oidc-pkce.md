# ADR-020: Admin Identity Modes and Google OIDC + PKCE Verification

Status: accepted (2026-12-12)

## Context
At stage S0, `@adzunova.tech` addresses configured as Gmail "send mail as" aliases on a personal Gmail account are not standalone Google Workspace or Cloud Identity accounts, so `hd=adzunova.tech` cannot succeed until Google Workspace / Cloud Identity is provisioned. Meanwhile, admin authentication must never rely on email matching alone or auto-provision uninvited users.

## Decision
1. Support two explicit `ADMIN_IDENTITY_MODE` values:
   - `allowlist_sub` (stage S0 only): allows only invited staff whose Google `sub` matches an explicitly allowlisted/bound `staff_identities` record, paired with mandatory hardware-key passkeys and Cloudflare Access. A startup guard MUST refuse `allowlist_sub` if `LIVE_MONEY_MODE=true` or more than one active staff account exists.
   - `workspace_domain` (target): requires verified Google `hd === "adzunova.tech"` in addition to an active invitation / bound `sub` and passkeys.
2. Implement Google OpenID Connect Authorization Code Flow with PKCE (`S256`), `state`, `nonce` bound to a short-lived `__Host-` pre-login cookie, and `prompt=select_account` using a dedicated Google OAuth Web Client (`Adzunova Admin Login`) requesting only `openid email profile`.
3. Verify the returned ID token server-side against Google's JWKS (`https://www.googleapis.com/oauth2/v3/certs` via `https://accounts.google.com/.well-known/openid-configuration`) using `jose`: signature, `iss`, `aud` (admin client ID), `exp`, `iat`, `nonce`, `email_verified === true`, and `sub`. Discard Google access/refresh tokens immediately after verification.
4. Bind `sub` on first invited sign-in; all subsequent logins match strictly by `sub` (never by mutable email).

## References
- Google Identity OpenID Connect: https://developers.google.com/identity/protocols/oauth2/openid-connect (read 2026-12-12)
- Google OIDC Discovery: https://accounts.google.com/.well-known/openid-configuration (read 2026-12-12)

## Consequences
- Solo founder can build and test securely in S0 without creating a weak email-only bypass, while production multi-staff/live-money operation strictly enforces `workspace_domain`.
