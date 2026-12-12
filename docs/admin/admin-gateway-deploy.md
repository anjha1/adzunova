# Adzunova Super Admin Gateway — Render & Cloudflare Deployment Runbook

## 1. Google Cloud Console (`project=adzunova`)
- Create a dedicated Web OAuth Client named **`Adzunova Admin Login`** (separate from `Adzunova Web Client` and `Adzunova YouTube Connect`).
- **Authorized JavaScript origins:** `https://admin.adzunova.tech` (and `http://localhost:3001` for local dev).
- **Authorized redirect URIs:** `https://admin.adzunova.tech/api/auth/google/callback` (and `http://localhost:3001/api/auth/google/callback`).
- **Scopes:** `openid`, `email`, `profile` only.
- If OAuth consent screen is in Testing, add the founder/staff Google account(s) under **Test users**.

## 2. Cloudflare DNS, Zero Trust Access & WAF
- **DNS:** Add proxied `CNAME` `admin.adzunova.tech` pointing to the Render `adzunova-admin` service hostname.
- **Cloudflare Zero Trust (Access):** Create a self-hosted application for `admin.adzunova.tech` allowing only named staff identities (and hardware security keys where supported).
- **Cloudflare WAF / Rate Limiting:** Rate-limit `/login` and `/api/auth/*`; do not apply public-site bot allowlists to `admin.adzunova.tech`.

## 3. Render Services & Environment Variables

### Service A: `adzunova-admin-api` (Node Web / Private Service)
- Build: `pnpm install --frozen-lockfile && pnpm --filter @adzunova/admin-api build`
- Start: `pnpm --filter @adzunova/admin-api start`
- Env vars (paste keys, fill secrets in Render):
  - `NODE_ENV=production`
  - `ADMIN_API_PORT=4102`
  - `MONGODB_URI=<same Atlas cluster URI>`
  - `ADMIN_MONGODB_DB_NAME=adzunova_admin`
  - `ADMIN_ORIGIN=https://admin.adzunova.tech`
  - `ADMIN_IDENTITY_MODE=allowlist_sub` *(switch to `workspace_domain` before enabling `LIVE_MONEY_MODE=true` or inviting a 2nd staff member)*
  - `ADMIN_ALLOWED_GOOGLE_DOMAIN=adzunova.tech`
  - `ADMIN_ALLOWLIST_GOOGLE_SUBS=<founder Google sub ID>`
  - `LIVE_MONEY_MODE=false`
  - `ADMIN_GOOGLE_CLIENT_ID=<from Adzunova Admin Login>`
  - `ADMIN_GOOGLE_CLIENT_SECRET=<from Adzunova Admin Login>`
  - `ADMIN_SESSION_SECRET=<random 64-hex string>`
  - `ADMIN_INTERNAL_API_SECRET=<random 64-hex string, shared with adzunova-admin>`
  - `ADMIN_WEBAUTHN_RP_ID=admin.adzunova.tech`
  - `ADMIN_WEBAUTHN_ORIGIN=https://admin.adzunova.tech`
  - `ADMIN_SESSION_IDLE_MINUTES=15`
  - `ADMIN_SESSION_ABSOLUTE_HOURS=8`
  - `ADMIN_MAX_CONCURRENT_SESSIONS=2`
  - `ADMIN_SECURITY_ALERT_EMAIL=security@adzunova.tech`
  - `ADMIN_BREAK_GLASS_ALERT_EMAIL=admin@adzunova.tech`

### Service B: `adzunova-admin` (Always-On Next.js Web Service, Custom Domain `admin.adzunova.tech`)
- Build: `pnpm install --frozen-lockfile && pnpm --filter @adzunova/admin build`
- Start: `pnpm --filter @adzunova/admin start`
- Env vars:
  - `NODE_ENV=production`
  - `ADMIN_API_URL=<Render internal/private URL of adzunova-admin-api>`
  - `ADMIN_INTERNAL_API_SECRET=<same 64-hex string as adzunova-admin-api>`

## 4. First-Time Bootstrap (One-Time Only)
1. Run once from a trusted shell with `MONGODB_URI` & `ADMIN_ORIGIN=https://admin.adzunova.tech`:
   `pnpm --filter @adzunova/admin-api bootstrap -- --email <your-google-email>`
2. Open the printed `/login?invite=...` link on `https://admin.adzunova.tech`.
3. Sign in with Google, enroll **2 passkeys** (hardware security key required for Super Admin).
4. Bootstrap disables itself permanently in `staff_bootstrap_state` once enrollment completes.
