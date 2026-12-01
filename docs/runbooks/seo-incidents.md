# Adzunova — SEO Incident Runbooks

## 1. Sudden Indexing Drop
1. Check `https://adzunova.tech/robots.txt` and `https://adzunova.tech/sitemap.xml` return `200 OK`.
2. Inspect affected URLs in Google Search Console URL Inspection (check `X-Robots-Tag`, `<meta name="robots">`, and `rel="canonical"`).
3. Run `node scripts/seo-guard.mjs` locally to confirm no accidental `noindex` or `cookies()` regression.

## 2. Accidental `noindex` on Public Route
1. Check `apps/web/src/lib/seo/indexation.ts` (`NOINDEX_PREFIXES`) and `apps/web/src/proxy.ts`.
2. Deploy fix, purge Cloudflare HTML cache for affected paths, and request re-indexing in Search Console.

## 3. Sitemap Failure / 404
1. Verify `apps/web/src/app/sitemap.ts` compiles statically in `pnpm --filter @adzunova/web build`.
2. Check Render deploy logs and Cloudflare cache rules (`/sitemap.xml` should not serve stale 404s).

## 4. Mass 404s / Slug Migration
1. Add legacy paths to `STATIC_REDIRECTS` or `SLUG_HISTORY_REDIRECTS` in `apps/web/src/lib/seo/redirects.ts` (single-hop `308`, no chains).
2. For permanently deleted creator profiles, return HTTP `410 Gone` and remove from sitemap immediately.
