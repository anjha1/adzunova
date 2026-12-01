# Adzunova — Internationalization (i18n) SEO Plan

**Current Locale:** `en-IN` (`<html lang="en-IN">`, `openGraph.locale: 'en_IN'`).

## Planned Expansion (e.g. Hindi `hi-IN`)
- **URL Structure:** Separate subpaths (`/hi/...`) rather than cookie/header-switched content at the same URL.
- **Hreflang Rules:** Emit reciprocal `<link rel="alternate" hreflang="en-IN" ...>`, `<link rel="alternate" hreflang="hi-IN" ...>`, and `hreflang="x-default"` only on pages with **real, human-reviewed translations**.
- **Prohibition:** Never publish unreviewed machine-translated pages (scaled low-quality content).
- **Switcher:** Use crawlable `<a href="...">` links rather than JS-only `<select>` handlers.
