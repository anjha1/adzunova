# Adzunova — SEO Launch & Search Console Checklist

1. **Preserve DNS Verification:** Do **NOT** delete the Cloudflare DNS TXT record (Google Search Console Domain property & Google Cloud branding depend on it).
2. **Deploy & Verify Live Endpoints:**
   - `https://adzunova.tech/robots.txt` → `200 OK`, references `Sitemap: https://adzunova.tech/sitemap.xml`
   - `https://adzunova.tech/sitemap.xml` → `200 OK`, valid XML with canonical `https://adzunova.tech/...` URLs
   - `https://api.adzunova.tech/` → returns `X-Robots-Tag: noindex, nofollow`; `https://api.adzunova.tech/robots.txt` → `Disallow: /`
3. **Cloudflare Rules (Owner):**
   - Bypass cache for `/api/*`, `/creator/*`, `/brand/*`, `/auth/*`.
   - Allow verified bots (`Googlebot`, `Bingbot`) through Bot Fight Mode on public pages, `/robots.txt`, and `/sitemap.xml`.
   - Enable Brotli, HTTP/3, HSTS; keep Rocket Loader **OFF**.
4. **Render:** Disable or keep `308` redirects active on legacy `adzunova-web.onrender.com` and `adzunova-wk30.onrender.com`.
5. **Search Console & Bing:**
   - Submit `https://adzunova.tech/sitemap.xml` in Google Search Console.
   - Import property into Bing Webmaster Tools and verify IndexNow when enabled.
6. **Analytics Decision (Owner):** Choose GA4 with Consent Mode v2 (behind DPDP consent banner) or cookieless Plausible/Umami; never send PII.
