# ADR-019: Separate Admin Origin, Application, and Staff Persistence Boundary

Status: accepted (2026-12-12)

## Context
Existing customer authentication in `apps/web` (`adzunova_session`, `services/identity-service`) serves `BRAND` and `CREATOR` users on `adzunova.tech`. A legacy admin route (`apps/web/src/app/api/admin/disputes/[id]/resolve/route.ts`) currently checks `session.user.role !== 'ADMIN'` inside the public web app, and `apps/admin` currently contains only a Next.js 16.4.6 scaffold without `src/`.

## Decision
1. Isolate the staff operations console into a dedicated Next.js application (`apps/admin`) and dedicated backend service (`services/admin-api`) deployed on `admin.adzunova.tech` (separate Render service behind Cloudflare Zero Trust Access + WAF/Turnstile).
2. Keep `apps/web` and `services/identity-service` strictly for customer (`BRAND` / `CREATOR`) identities. Remove any `/admin` UI or `/api/admin/*` routes from `apps/web` once migrated to `admin-api`, and never link `admin.adzunova.tech` from `apps/web`.
3. Store staff accounts, Google `sub` bindings, WebAuthn credentials, sessions, invitations, recovery codes, break-glass state, and hash-chained audit logs in a dedicated PostgreSQL `staff` schema (`DATABASE_URL`), completely isolated from MongoDB `adzunova_identity`.

## Consequences
- Compromise or misconfiguration of customer session cookies (`adzunova_session`) cannot grant admin access.
- Staff accounts cannot overlap with customer creator/brand accounts without triggering conflict-of-interest controls.
- Requires provisioning a dedicated Render web service and PostgreSQL database for `admin-api` / `apps/admin`.

## Verification
- Automated CI/security checks verifying `apps/web` contains no admin routes or links to `admin.adzunova.tech`, and `apps/admin` serves `X-Robots-Tag: noindex, nofollow`, `Disallow: /` in `robots.txt`, and `frame-ancestors 'none'`.
