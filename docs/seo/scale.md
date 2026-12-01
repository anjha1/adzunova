# Adzunova — SEO Scale & Governance Architecture (Millions of Creator Profiles)

## 1. Quality-Gated Indexability
- Indexability is **opt-in + quality-gated** via `evaluateCreatorProfileIndexability()` (`isPublished`, `allowIndexing`, `hasVerifiedSocial`, `bioLength >= 20`).
- Thin or unverified profiles remain `noindex` to protect crawl budget and domain quality signals.

## 2. Sitemap Sharding & Capacity Math
- **Limit:** Max `50,000` URLs and `50 MB` uncompressed per sitemap shard (`generateSitemaps` in Next.js).
- **Capacity for 1,000,000 indexable profiles:**
  - `1,000,000 / 50,000 = 20` profile shards + `1` static/blog shard = **21 shards** listed in `/sitemap.xml`.
  - At ~110 bytes per `<url>` XML entry, each 50k shard is ~`5.5 MB` uncompressed (~`550 KB` Brotli/gzipped).
  - Read exclusively from a dedicated indexed projection (`slug`, `updatedAt`, `indexable: true`) — never heavy OLTP joins — keeping shard generation under ~`250 ms`.

## 3. Origin Protection & Caching
- Public marketing pages are statically prerendered (`○ Static`).
- Profile pages use tag-based revalidation + CDN caching with `stale-while-revalidate` and conditional `304` responses.
- `Crawl-delay` is ignored by Googlebot, so origin rate-limiting admits verified Googlebot/Bingbot (reverse-DNS verified) while bounding unverified scrapers.

## 4. Removal & Opt-Out Pipeline
- Creator opt-out (`allowIndexing = false`) immediately removes the profile from the indexable projection/sitemap and serves `noindex, nofollow`.
- Deleted profiles return HTTP `410 Gone` and trigger urgent removal if needed.
