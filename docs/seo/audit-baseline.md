# Adzunova — Phase 0 SEO Audit & Baseline

**Date:** 1 Dec 2026  
**Target:** `https://adzunova.tech` (Next.js 16, Cache Components enabled, Render + Cloudflare)  
**Scope:** Read-only baseline audit (no behavior changes).

---

## 1. Live Crawl Results (`https://adzunova.tech`)

All marketing pages return full SSR/prerendered HTML in the initial response (no JS-only blank shell).

| Path | Status | ms | Canonical | Meta Robots | Title (raw) | Desc Len | H1 | Words | JSON-LD |
|---|---:|---:|---|---|---|---|---:|---:|---|
| `/` | 200 | 649 | *(missing)* | `index, follow` | `Adzunova — Global Creator & Brand Collaboration Platform \| Adzunova` | 132 | 1 | 423 | None |
| `/product` | 200 | 299 | *(missing)* | `index, follow` | `Platform Overview & Capabilities \| Adzunova \| Adzunova` | 135 | 1 | 573 | None |
| `/solutions` | 200 | 290 | *(missing)* | `index, follow` | `Solutions for Creators, Brands & Agencies \| Adzunova \| Adzunova` | 129 | 1 | 455 | None |
| `/for-brands` | 200 | 290 | *(missing)* | `index, follow` | `For Brands & Agencies — Influencer Marketing Infrastructure \| Adzunova \| Adzunova` | 113 | 1 | 578 | None |
| `/for-creators` | 200 | 274 | *(missing)* | `index, follow` | `For Creators — Monetize & Partner with Brands \| Adzunova \| Adzunova` | 135 | 1 | 589 | None |
| `/pricing` | 200 | 299 | *(missing)* | `index, follow` | `Transparent Pricing — Zero Setup Fees \| Adzunova \| Adzunova` | 112 | 1 | 274 | None |
| `/resources` | 200 | 289 | *(missing)* | `index, follow` | `Resources, Guides & Ecosystem Insights \| Adzunova \| Adzunova` | 86 | 1 | 611 | None |
| `/trust` | 200 | 274 | *(missing)* | `index, follow` | `Trust, Safety & Advisory Intelligence \| Adzunova \| Adzunova` | 124 | 1 | 712 | None |
| `/faq` | 200 | 276 | *(missing)* | `index, follow` | `Frequently Asked Questions \| Adzunova \| Adzunova` | 109 | 1 | 375 | None |
| `/privacy` | 200 | 282 | *(missing)* | `index, follow` | `Privacy Policy \| Adzunova \| Adzunova` | 90 | 1 | 733 | None |
| `/terms` | 200 | 330 | *(missing)* | `index, follow` | `Terms of Service \| Adzunova \| Adzunova` | 78 | 1 | 339 | None |
| `/cookies` | 200 | 279 | *(missing)* | `index, follow` | `Cookie Policy \| Adzunova \| Adzunova` | 103 | 1 | 316 | None |
| `/data-deletion` | 200 | 365 | *(missing)* | `index, follow` | `Data Deletion Instructions \| Adzunova \| Adzunova` | 81 | 1 | 351 | None |
| `/auth/creator/sign-in` | 200 | 284 | *(missing)* | `index, follow` **(RISK)** | `Adzunova — Global Creator & Brand Collaboration Marketplace` | 178 | 0 | 104 | None |
| `/auth/brand/sign-in` | 200 | 1032 | *(missing)* | `index, follow` **(RISK)** | `Adzunova — Global Creator & Brand Collaboration Marketplace` | 178 | 0 | 104 | None |
| `/robots.txt` | **404** | 404 | — | — | — | 0 | 0 | 0 | — |
| `/sitemap.xml` | **404** | 682 | — | — | — | 0 | 0 | 0 | — |
| `/this-page-does-not-exist-404-check` | 404 | 363 | — | — | — | 0 | 0 | 0 | — |
| `/For-Brands` | 404 | 264 | — | — | — | 0 | 0 | 0 | — |
| `/pricing/` | 308 → `/pricing` | 355 | — | — | — | 0 | 0 | 0 | — |

### Key Technical Defects Observed
1. **Missing `rel="canonical"` everywhere:** `apps/web/src/app/layout.tsx` only sets `metadataBase` if `APP_BASE_URL` / `NEXT_PUBLIC_APP_URL` / `APP_URL` is set, and no route defines `alternates.canonical`.
2. **Duplicate Brand Suffix (`| Adzunova | Adzunova`):** `layout.tsx` sets `title.template: '%s | Adzunova'`, while child pages also include `| Adzunova` in their `title`.
3. **Auth routes are indexable:** `/auth/**` inherits `index, follow` from root `layout.tsx` and has no `X-Robots-Tag: noindex`.
4. **Missing `robots.txt` and `sitemap.xml`:** Both return HTTP 404.
5. **Zero structured data:** No `Organization`, `WebSite`, `BreadcrumbList`, or `FAQPage` JSON-LD on any route.
6. **`openGraph.locale` mismatch:** Currently `en_US` instead of `en_IN`.

---

## 2. Host, Protocol & Subdomain Variants

| URL | Status | Location / Content-Type | X-Robots-Tag | Risk |
|---|---:|---|---|---|
| `http://adzunova.tech/` | 301 | `https://adzunova.tech/` | — | OK |
| `https://www.adzunova.tech/` | 301 | `https://adzunova.tech/` | — | OK |
| `https://adzunova-web.onrender.com/` | **200** | `text/html` (`index, follow`, no canonical) | *(none)* | **CRITICAL duplicate content** |
| `https://adzunova-wk30.onrender.com/` | **200** | `text/html` (`index, follow`, no canonical) | *(none)* | **CRITICAL duplicate content** |
| `https://adzunova.onrender.com/` | 404 | `text/plain` | *(none)* | OK (not serving app) |
| `https://adzunova-api.onrender.com/` | **200** | `application/json` | *(none)* | **HIGH — API JSON indexable** |
| `https://api.adzunova.tech/` | **200** | `application/json` | *(none)* | **HIGH — API JSON indexable** |
| `https://api.adzunova.tech/robots.txt` | **404** | `text/html` | *(none)* | **HIGH — missing Disallow** |
| `https://cdn.adzunova.tech/` | 404 | `text/html` | *(none)* | OK |
| `https://cdn.adzunova.tech/robots.txt` | 200 | `text/plain` | — | Present (`max-age=14400`) |

---

## 3. Search Console "10 Indexed / 3 Not Indexed" Diagnosis
- **Confirmed from codebase & live crawl:** Without the exported Search Console Coverage CSV, the exact 3 URLs cannot be named with 100% certainty. Based on the live HTTP responses, the likely candidates are:
  1. Redirect variants (`http://adzunova.tech/`, `https://www.adzunova.tech/`, or `/pricing/`) → *"Page with redirect"*.
  2. Missing crawl files (`/robots.txt`, `/sitemap.xml`) → *"Not found (404)"*.
  3. Thin/duplicate auth pages (`/auth/creator/sign-in`, `/auth/brand/sign-in` — identical title/description, 0 H1, 104 words) → *"Duplicate without user-selected canonical"* or *"Crawled - currently not indexed"*.
- **Fix:** Implement `app/robots.ts`, `app/sitemap.ts`, self-referencing canonicals, `noindex` on `/auth/**`, and 301/308 redirects for all `onrender.com` hosts in Phase 1.

---

## 4. Indexation Matrix (Target State)

| Group | Routes | Policy |
|---|---|---|
| **INDEX** | `/`, `/product`, `/solutions`, `/for-brands`, `/for-creators`, `/pricing`, `/resources`, `/trust`, `/faq`, `/privacy`, `/terms`, `/cookies`, `/data-deletion`, `/c/[slug]` (only consented + published + verified + complete) | `index, follow` + self-canonical + in sitemap |
| **NOINDEX** | `/auth/**`, `/creator/**`, `/brand/**`, `/data-deletion-status/**`, `/api/**`, search/filter/sort URLs, preview/draft pages | `noindex, nofollow` (meta + `X-Robots-Tag`), excluded from sitemap |

---

## 5. Core Web Vitals Baseline
- `lighthouse` CLI is not installed in the local workspace (`LH_EXIT:1`); lab LCP/INP/CLS scores are **not yet measured** and will be recorded once Lighthouse CI is added in Phase 3.
- Server TTFB baseline from live probe: `274–365 ms` on static/prerendered marketing routes, `649 ms` on `/`.
