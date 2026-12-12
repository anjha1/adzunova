# Adzunova Super Admin Gateway — Render & Cloudflare Deployment Runbook

## 1. Google Cloud Console (`project=adzunova`)
- OAuth Client: **`Adzunova Admin Login`** (already created).
- Origins: `https://admin.adzunova.tech`, `http://localhost:3001`.
- Redirect URIs: `https://admin.adzunova.tech/api/auth/google/callback`, `http://localhost:3001/api/auth/google/callback`.
- Scopes: `openid`, `email`, `profile`.

## 2. Render Services (Minimal Essential Variables)

### Service A: `adzunova-admin-api`
- Build: `pnpm install --frozen-lockfile && pnpm --filter @adzunova/admin-api build`
- Start: `pnpm --filter @adzunova/admin-api start`
- Essential Env Vars (reuses `MONGODB_URI` & `AUTH_SESSION_SECRET`):
  - `NODE_ENV=production`
  - `MONGODB_URI=<same as adzunova-api>`
  - `AUTH_SESSION_SECRET=<same as adzunova-api>`
  - `ADMIN_GOOGLE_CLIENT_ID=<from Adzunova Admin Login>`
  - `ADMIN_GOOGLE_CLIENT_SECRET=<from Adzunova Admin Login>`
  - `ADMIN_IDENTITY_MODE=allowlist_sub` *(switch to `workspace_domain` before `LIVE_MONEY_MODE=true` or 2nd staff)*
  - `ADMIN_ALLOWLIST_GOOGLE_SUBS=<founder Google sub ID>`

*(Optional overrides have safe defaults in production: `ADMIN_ORIGIN=https://admin.adzunova.tech`, `ADMIN_WEBAUTHN_RP_ID=admin.adzunova.tech`, `ADMIN_MONGODB_DB_NAME=adzunova_admin`, `PORT` auto-bound from Render).*

### Service B: `adzunova-admin`
- Build: `pnpm install --frozen-lockfile && pnpm --filter @adzunova/admin build`
- Start: `pnpm --filter @adzunova/admin start`
- Essential Env Vars:
  - `NODE_ENV=production`
  - `ADMIN_API_URL=https://adzunova-admin-api.onrender.com`
  - `AUTH_SESSION_SECRET=<same as adzunova-admin-api>`

## 3. First-Time Bootstrap (One-Time Only)
1. Run once from a trusted shell with `MONGODB_URI` & `ADMIN_ORIGIN=https://admin.adzunova.tech`:
   `pnpm --filter @adzunova/admin-api bootstrap -- --email <your-google-email>`
2. Open the printed `/login?invite=...` link on `https://admin.adzunova.tech`, sign in with Google, and enroll **2 passkeys**.
3. Bootstrap disables itself permanently in DB once enrollment completes.
