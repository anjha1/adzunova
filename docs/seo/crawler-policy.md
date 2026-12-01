# Adzunova — Crawler & AI Bot Policy

**Canonical Origin:** `https://adzunova.tech`  
**Last Updated:** 1 Dec 2026

## 1. Search & AI Crawler Rules (`robots.txt`)
- **Public marketing & content routes** (`/`, `/product`, `/solutions`, `/for-brands`, `/for-creators`, `/pricing`, `/resources`, `/trust`, `/faq`, `/privacy`, `/terms`, `/cookies`, `/data-deletion`, `/c/*`): **Allowed** for search engines and AI search/retrieval crawlers (`Search generative AI: Include` in Google Search Console).
- **Private & application routes** (`/api/`, `/creator/`, `/brand/`, `/admin/`, `/data-deletion-status/`): **Disallowed** in `robots.txt` and also protected with `X-Robots-Tag: noindex, nofollow`.
- **Auth routes (`/auth/*`):** Kept **crawlable** in `robots.txt` while serving `<meta name="robots" content="noindex, nofollow">` + `X-Robots-Tag: noindex, nofollow`.  
  *Rule:* `Disallow` does not remove already-indexed URLs and prevents Googlebot from reading `noindex`. Keeping `/auth/*` crawlable with `noindex` ensures any indexed auth URL is cleanly dropped from the index.

## 2. Subdomains
- **`api.adzunova.tech`**: Serves `robots.txt` (`User-agent: *\nDisallow: /`) and sends `X-Robots-Tag: noindex, nofollow` on all responses including the root health JSON.
- **`cdn.adzunova.tech`**: Keeps public OG/marketing images crawlable; private objects live in `private-vault` and are never exposed publicly.
