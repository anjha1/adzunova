# ADR-021: Mandatory WebAuthn Passkeys, __Host- Sessions, and Break-Glass

Status: accepted (2026-12-12)

## Context
Google Sign-In alone proves authentication to Google, not device possession or local second-factor enforcement for Adzunova's Super Admin gateway.

## Decision
1. Require WebAuthn/Passkeys as a mandatory second factor using `@simplewebauthn/server` and `@simplewebauthn/browser` (v13+):
   - Scope `RP_ID` to `admin.adzunova.tech` (or `localhost` in local dev only) so credentials cannot be phished or replayed across other subdomains.
   - Require `userVerification: 'required'` and persist/verify signature `counter` updates to detect cloned authenticators.
   - Require at least **two** enrolled authenticators before granting console access.
2. Use server-side sessions in PostgreSQL (`staff_sessions`) with `__Host-admin_session` cookies (`HttpOnly`, `Secure`, `Path=/`, `SameSite=Lax`, no `Domain` attribute).
   - Rotate session IDs on login and privilege/step-up transitions.
   - Enforce 15-minute idle timeout, 8-hour absolute timeout, maximum 2 concurrent sessions for Super Admin, and 5-minute passkey step-up for sensitive actions.
3. Provide one-time CLI bootstrap for the first Super Admin (permanently disabled in DB once enrollment finishes), dual-custodian break-glass independent of Google (2-hour expiry + incident + alerts), and append-only hash-chained `staff_audit_logs`.

## References
- SimpleWebAuthn Server & Browser v13 documentation: https://simplewebauthn.dev/docs/packages/server (read 2026-12-12)

## Consequences
- Every admin session is cryptographically bound to `admin.adzunova.tech` and a hardware/platform authenticator, with revocable server-side state and tamper-evident audit logging.
