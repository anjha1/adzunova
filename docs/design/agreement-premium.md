# ADZUNOVA — Premium Agreement PDF + Secure "View Agreement" Experience

## PART A — WHAT YOUR SCREENSHOTS SHOW (evidence)

| # | Where | Problem |
|---|---|---|
| 1 | PDF | Looks like a text dump: monospaced font, ASCII dashes (`-----`), no layout, no logo, no hierarchy, no page numbers. Not a premium or enterprise-grade document. |
| 2 | PDF | **Truncated brief**: "...Use attrac" (cut at a fixed character count). A legal document must never truncate the brief. |
| 3 | PDF | Internal database ids are printed (brand id `c97313...`, creator id `d4dc7a...`, booking uuid, agreement uuid). Show friendly references instead (e.g. `AGR-2026-000123`). |
| 4 | PDF | Machine timestamp "2026-11-28T18:28:43.371Z" (UTC ISO). Use a human format in IST, e.g. `28 Nov 2026, 11:58 PM IST`. |
| 5 | PDF | Money printed as "INR 2,000" (font could not render ₹). Needs embedded fonts, ₹ symbol, Indian digit grouping (₹1,00,000.00) and amount in words. |
| 6 | PDF | Placeholders such as "[PENDING SIGN-OFF] Governing law..." sit inside a document that parties are asked to sign. Until legal approves the template, the document must be visibly marked **DRAFT — NOT FOR SIGNATURE** and signing must be blocked server-side. |
| 7 | PDF | No signature blocks, no verification QR, no document fingerprint, no brand legal details (legal name, GSTIN, address). |
| 8 | Viewer | "View Agreement PDF" opens a raw Cloudflare R2 presigned URL in a new tab. The address bar exposes the R2 account host, the bucket name and the object key (and the signed query), which can leak through history, screenshots and referrers. Serve the file through our own authorized route and an in-app viewer. |
| 9 | Env | The URL shows bucket `adzunova-dev-private`. If this was the production site, production is using a **dev bucket**. Confirm environment separation (production must use `private-vault`). |
| 10 | UI | Date shown as `12/3/2026` (ambiguous: 12 March or 3 December). Use an unambiguous format (`03 Dec 2026`). |
| 11 | UI | "E-sign not configured" is honest and correct. Keep that honesty; do not add buttons that do nothing. |

## PART B — PREMIUM DESIGN SPECIFICATION

### B1. Design principles
Calm, high-trust, legal-grade. Think Stripe invoices meets DocuSign certificates: generous whitespace, one accent colour, strict typographic scale, tables that breathe, nothing decorative that costs legibility. Must also print well in black and white.

### B2. Document system (A4 portrait)
- **Grid and margins:** 20 mm left/right, 24 mm top (header), 22 mm bottom (footer); 12-column grid, 8 mm gutters; 4 pt baseline rhythm.
- **Typefaces (embedded, open-licence, subsetted):** Inter for headings, labels, tables, numerals (tabular figures); a refined serif (for example Source Serif 4) for clause body text; Noto Sans Devanagari as fallback so Hindi names render. Verify ₹ (U+20B9) glyph coverage in every font used; amounts always use Inter.
- **Type scale:** Title 24/30 semibold; Section heading 11/16 semibold, small caps or tracked uppercase; Clause body 9.5/14; Table 8.5/12; Footer 7.5/10.
- **Colour tokens (from the app's design tokens, AA contrast on white):** ink `#0F172A`, text `#1F2937`, muted `#64748B`, hairline `#E2E8F0`, tint `#F8FAFC`, accent = brand primary (used only for rules, chips and table header tint at ~8%), success `#047857` (signed seal), warning `#B45309` (draft banner).
- **Header (every page):** logo left, document title and reference right (`Creator–Brand Collaboration Agreement · AGR-2026-000123 · v1`), hairline below. **Footer:** left reference + template version; centre `Page 2 of 7`; right `adzunova.tech/verify`.
- **Status treatment:** DRAFT = amber top banner "DRAFT — NOT FOR SIGNATURE" + light diagonal watermark; READY FOR SIGNATURE / PARTIALLY SIGNED = small status chip on page 1; FULLY SIGNED = green seal on the signature page + "Signed via Adzunova e-sign"; SUPERSEDED = diagonal "Superseded by v2"; CANCELLED/EXPIRED = grey stamp.

### B3. Page-by-page layout

PAGE 1 — AGREEMENT SUMMARY  
PAGE 2 — COMMERCIAL TERMS  
PAGES 3+ — TERMS AND CONDITIONS  
SCHEDULE A — BRIEF (full, never truncated)  
SCHEDULE B — DELIVERABLES AND TIMELINE  
SIGNATURE PAGE  
FINAL PAGE — CERTIFICATE OF COMPLETION AND AUDIT TRAIL  
ANNEXURE C — REFERENCES  

### B4. In-app "View Agreement" experience
Route: `/api/bookings/[id]/agreement/pdf` streams the PDF through an authorized server-side route.
No raw presigned R2 URLs exposed to the browser.

## PART D — OWNER TO-DO
1. Supply (or approve) the agreement clause text and have a lawyer set the template to APPROVED; until then the PDF stays DRAFT and e-sign stays blocked.
2. Provide brand legal details (legal name, GSTIN, registered address) through business verification so the Brand block is real.
3. Provide the e-sign provider decision (OTP in-app vs Aadhaar eSign) as noted in `docs/payments/decisions.md`.
4. Confirm which environment generated the `adzunova-dev-private` URL and make sure production uses `private-vault` (do not set `R2_DEV_ENDPOINT` on Render production).
5. Review the rendered samples (draft, ready, signed) and approve the visual design before the template is frozen.
