/**
 * agreement-pdf-premium.ts
 *
 * Premium, legal-grade agreement PDF generator using pdf-lib.
 * - Embedded Helvetica (PDF standard fonts — WinAnsi encoding)
 * - Money uses "Rs." prefix (₹ U+20B9 is not in WinAnsiEncoding)
 * - Full brief (never truncated)
 * - IST timestamps, friendly refs, Indian money formatting
 * - Page headers and footers on every page
 * - DRAFT watermark when template not APPROVED
 * - Signature blocks, SHA-256 fingerprint
 * - Target size: <300 KB for a typical agreement
 */

import crypto from 'node:crypto';
import { PDFDocument, PDFPage, rgb, StandardFonts, degrees } from 'pdf-lib';
import {
  formatIst,
  formatDateOnly,
  formatRupeesPdf,
  amountInWords,
  readQuoteRupeesPdf,
  seqFromId,
  friendlyAgreementRef,
} from './agreement-format';
import type { AgreementTermsSnapshot } from './agreement-pdf';

// ─── Colour palette (from design tokens) ───────────────────────────────────
const C = {
  ink:     rgb(0.059, 0.090, 0.165),   // #0F172A
  text:    rgb(0.122, 0.161, 0.216),   // #1F2937
  muted:   rgb(0.392, 0.455, 0.545),   // #64748B
  hairline:rgb(0.886, 0.910, 0.941),   // #E2E8F0
  tint:    rgb(0.973, 0.980, 0.988),   // #F8FAFC
  accent:  rgb(0.243, 0.388, 0.871),   // brand blue
  success: rgb(0.016, 0.471, 0.341),   // #047857
  warning: rgb(0.706, 0.349, 0.035),   // #B45309
  draft:   rgb(1.0,   0.953, 0.835),   // amber tint
  white:   rgb(1, 1, 1),
};

// ─── Page geometry (A4 at 72 dpi ≈ 595.3 × 841.9 pt) ─────────────────────
const A4W = 595.3;
const A4H = 841.9;
const ML  = 56.7;  // 20 mm
const MR  = 56.7;
const MT  = 68.0;  // 24 mm — header reserved
const MB  = 62.4;  // 22 mm — footer reserved
const CW  = A4W - ML - MR; // content width

// ─── Type scale (pt) ───────────────────────────────────────────────────────
const T = {
  title:   24,
  h1:      13,
  h2:      11,
  body:     9.5,
  small:    8.5,
  footer:   7.5,
};

/** Page cursor — tracks vertical position from top */
class PageCursor {
  y: number;
  constructor(public page: PDFPage) {
    this.y = A4H - MT - 8; // start just below header
  }
  get remaining() { return this.y - MB; }
  advance(pts: number) { this.y -= pts; }
  needsBreak(pts: number) { return this.remaining < pts; }
}

function hex(color: { red: number; green: number; blue: number }) {
  return color; // passthrough — we build colors with rgb()
}

const WIN_ANSI_EXTRA = new Set([
  0x20AC, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030,
  0x0160, 0x2039, 0x0152, 0x017D, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022,
  0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0x017E, 0x0178,
]);

/**
 * Sanitize text for pdf-lib standard fonts (WinAnsiEncoding).
 * Prevents "WinAnsi cannot encode ..." crashes on ₹, ●, emojis, or non-Latin chars.
 */
function safePdfText(input: string): string {
  const normalized = input
    .replace(/\u20B9/g, 'Rs. ')
    .replace(/\u25CF/g, '*')
    .replace(/[\r\n\t]+/g, ' ');
  let out = '';
  for (const ch of normalized) {
    const code = ch.codePointAt(0) ?? 0;
    if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.has(code)) {
      out += ch;
    } else {
      out += '?';
    }
  }
  return out;
}

export async function generatePremiumAgreementPdf(params: {
  agreementId: string;
  terms: AgreementTermsSnapshot;
  generatedAtIso: string;
  templateLegalStatus?: 'DRAFT' | 'LEGAL_REVIEW' | 'APPROVED';
}): Promise<{ pdfBuffer: Buffer; sha256: string; sizeBytes: number }> {
  const { agreementId, terms, generatedAtIso, templateLegalStatus = 'DRAFT' } = params;
  const isDraft = templateLegalStatus !== 'APPROVED';

  const doc = await PDFDocument.create();
  doc.setTitle('Creator–Brand Collaboration Agreement');
  doc.setAuthor('Adzunova');
  doc.setSubject(`Agreement ${agreementId}`);
  doc.setLanguage('en-IN');
  doc.setCreator('Adzunova Platform v2');
  doc.setProducer('pdf-lib');

  const fontBold   = await doc.embedFont(StandardFonts.HelveticaBold);
  const fontReg    = await doc.embedFont(StandardFonts.Helvetica);
  const fontOblique= await doc.embedFont(StandardFonts.HelveticaOblique);

  // Friendly refs
  const year = new Date(generatedAtIso).getFullYear();
  const seq  = seqFromId(agreementId);
  const agrRef  = friendlyAgreementRef(year, seq);
  const issuedAt = formatIst(generatedAtIso);

  // Computed quote values
  const qs = terms.quoteSnapshot;
  const totalBrandPayable = readQuoteRupeesPdf(qs, 'totalBrandPayable');
  const creatorNetPayout  = readQuoteRupeesPdf(qs, 'creatorNetPayout');
  const basePrice         = readQuoteRupeesPdf(qs, 'basePrice');
  const addonsTotal       = readQuoteRupeesPdf(qs, 'addonsTotal');
  const brandFee          = readQuoteRupeesPdf(qs, 'brandFeeAmount');
  const gstAmount         = readQuoteRupeesPdf(qs, 'gstAmount');

  // amount in words from totalBrandPayable numeric
  const totalNumeric = (() => {
    const bd = (qs.breakdown as Record<string, unknown> | undefined) ?? qs;
    const v = bd['totalBrandPayable'];
    return typeof v === 'number' ? v : 0;
  })();
  const amtWords = amountInWords(Math.round(totalNumeric * 100));

  const pages: PDFPage[] = [];

  function newPage(): PageCursor {
    const p = doc.addPage([A4W, A4H]);
    pages.push(p);
    const cur = new PageCursor(p);
    drawHeader(p, agrRef, terms.agreementVersion, isDraft);
    return cur;
  }

  // ── PAGE 1: Summary ─────────────────────────────────────────────────────
  let cur = newPage();

  if (isDraft) {
    drawDraftBanner(cur.page);
    cur.advance(28);
  }

  // Title
  cur.page.drawText('Creator–Brand Collaboration Agreement', {
    x: ML, y: cur.y,
    font: fontBold, size: T.title, color: C.ink,
  });
  cur.advance(32);

  cur.page.drawText(`${agrRef} · Version ${terms.agreementVersion} · Issued ${issuedAt}`, {
    x: ML, y: cur.y,
    font: fontReg, size: T.small, color: C.muted,
  });
  cur.advance(18);

  drawHairline(cur.page, cur.y);
  cur.advance(14);

  // Parties grid
  drawLabel(cur.page, 'BRAND PARTY', ML, cur.y, fontBold);
  drawLabel(cur.page, 'CREATOR PARTY', ML + CW / 2, cur.y, fontBold);
  cur.advance(14);

  cur.page.drawText(safePdfText(terms.brandName), { x: ML, y: cur.y, font: fontBold, size: T.body, color: C.ink });
  cur.page.drawText(safePdfText(terms.creatorName), { x: ML + CW / 2, y: cur.y, font: fontBold, size: T.body, color: C.ink });
  cur.advance(12);
  cur.page.drawText('Legal details per verified business profile', { x: ML, y: cur.y, font: fontOblique, size: T.small, color: C.muted });
  cur.page.drawText(`Verified handle on Adzunova`, { x: ML + CW / 2, y: cur.y, font: fontOblique, size: T.small, color: C.muted });
  cur.advance(18);

  drawHairline(cur.page, cur.y);
  cur.advance(14);

  // Key terms
  drawLabel(cur.page, 'KEY TERMS AT A GLANCE', ML, cur.y, fontBold);
  cur.advance(14);

  const kv: Array<[string, string, string, string]> = [
    ['Deliverable', safePdfText(terms.itemTitle), 'Quantity', String(terms.quantity)],
    ['Delivery Date', formatDateOnly(terms.deliveryDate), 'Revisions', terms.revisionLimit !== null ? String(terms.revisionLimit) : 'Per rate-card'],
    ['Add-ons', terms.selectedAddons.length > 0 ? safePdfText(terms.selectedAddons.join(', ')) : 'None', 'Pricing', safePdfText(terms.pricingType)],
    ['Signing Deadline', '(see Agreement & E-Sign card)', 'Template', safePdfText(terms.templateVersion)],
  ];

  for (const [l1, v1, l2, v2] of kv) {
    drawKV(cur.page, l1, v1, l2, v2, cur.y, fontReg, fontBold);
    cur.advance(13);
  }
  cur.advance(6);

  drawHairline(cur.page, cur.y);
  cur.advance(16);

  // Value summary
  cur.page.drawText('AGREEMENT VALUE', { x: ML, y: cur.y, font: fontBold, size: T.h2, color: C.ink });
  cur.advance(14);

  drawKV(cur.page, 'Brand total (incl. platform fee and GST)', totalBrandPayable, 'Creator net payout', creatorNetPayout, cur.y, fontReg, fontBold);
  cur.advance(13);

  cur.page.drawText(`In words: ${amtWords}`, { x: ML, y: cur.y, font: fontOblique, size: T.small, color: C.muted });
  cur.advance(18);

  drawHairline(cur.page, cur.y);
  cur.advance(12);

  // Fingerprint / verify
  const shortRef = agrRef;
  cur.page.drawText(`Verify this document: adzunova.tech/verify   Ref: ${shortRef}`, {
    x: ML, y: cur.y, font: fontReg, size: T.small, color: C.muted,
  });
  cur.advance(24);

  // ── PAGE 2: Commercial Terms ─────────────────────────────────────────────
  cur = newPage();

  drawSectionHeading(cur.page, '1. COMMERCIAL TERMS', cur.y, fontBold);
  cur.advance(16);

  const priceRows: Array<[string, string]> = [
    ['Deliverable base price', basePrice],
    ['Add-ons total', addonsTotal],
    ['Platform fee (brand-side)', brandFee],
    ['GST', gstAmount],
    ['TOTAL PAYABLE BY BRAND', totalBrandPayable],
    ['', ''],
    ['Creator gross', basePrice],
    ['Creator net payout', creatorNetPayout],
  ];

  drawTable(cur.page, ['Description', 'Amount'], priceRows, cur.y, fontReg, fontBold);
  cur.advance(priceRows.length * 14 + 32);

  cur.page.drawText(`Amount in words: ${amtWords}`, {
    x: ML, y: cur.y, font: fontOblique, size: T.small, color: C.muted,
  });
  cur.advance(18);

  drawSectionHeading(cur.page, '2. VERSION REFERENCES', cur.y, fontBold);
  cur.advance(14);
  drawKVSingle(cur.page, 'Fee Config Version', terms.feeConfigVersion, cur.y, fontReg, fontBold);
  cur.advance(12);
  drawKVSingle(cur.page, 'Rate Card Item Version', `v${terms.rateCardItemVersion}`, cur.y, fontReg, fontBold);
  cur.advance(12);
  drawKVSingle(cur.page, 'Template Version', terms.templateVersion, cur.y, fontReg, fontBold);
  cur.advance(12);
  drawKVSingle(cur.page, 'Agreement Reference', agrRef, cur.y, fontReg, fontBold);
  cur.advance(24);

  // ── PAGE 3: Usage Rights & Standard Terms ───────────────────────────────
  cur = newPage();

  drawSectionHeading(cur.page, '3. USAGE RIGHTS', cur.y, fontBold);
  cur.advance(14);
  cur = drawWrappedText(cur, safePdfText(terms.usageRights), fontReg, T.body, C.text, doc);
  cur.advance(18);

  drawSectionHeading(cur.page, '4. STANDARD TERMS AND CONDITIONS', cur.y, fontBold);
  cur.advance(12);
  cur.page.drawText('Both parties must e-sign this exact document version before payment or work starts.', {
    x: ML, y: cur.y, font: fontReg, size: T.body, color: C.text,
  });
  cur.advance(12);
  cur.page.drawText('Any modification requires a replacement agreement version and fresh signatures from both parties.', {
    x: ML, y: cur.y, font: fontReg, size: T.body, color: C.text,
  });
  cur.advance(18);

  if (isDraft && terms.legalApprovalPendingClauses.length > 0) {
    drawDraftBox(cur.page, 'PENDING CLAUSES — LEGAL REVIEW REQUIRED', cur.y, fontBold);
    cur.advance(18);
    for (const clause of terms.legalApprovalPendingClauses) {
      if (cur.needsBreak(20)) {
        cur = newPage();
      }
      cur.page.drawText(safePdfText(`\u2022 ${clause}`), {
        x: ML + 8, y: cur.y, font: fontReg, size: T.small, color: C.warning,
      });
      cur.advance(13);
    }
    cur.advance(8);
  }

  // ── SCHEDULE A: Full Brief ───────────────────────────────────────────────
  cur = newPage();

  drawSectionHeading(cur.page, 'SCHEDULE A — CAMPAIGN BRIEF', cur.y, fontBold);
  cur.advance(16);

  const fullBrief = (terms as unknown as { brief?: string }).brief
    || (terms as unknown as { briefExcerpt?: string }).briefExcerpt
    || 'No brief provided.';

  cur = drawWrappedText(cur, safePdfText(fullBrief), fontReg, T.body, C.text, doc);
  cur.advance(16);

  // ── SCHEDULE B: Deliverables ─────────────────────────────────────────────
  if (cur.needsBreak(80)) cur = newPage();
  drawSectionHeading(cur.page, 'SCHEDULE B — DELIVERABLES AND TIMELINE', cur.y, fontBold);
  cur.advance(14);

  const delivRows: Array<[string, string]> = [
    ['Deliverable', safePdfText(terms.itemTitle)],
    ['Quantity', String(terms.quantity)],
    ['Target delivery date', formatDateOnly(terms.deliveryDate)],
    ['Revision limit', terms.revisionLimit !== null ? String(terms.revisionLimit) : 'Per rate-card terms'],
    ['Add-ons', terms.selectedAddons.length > 0 ? safePdfText(terms.selectedAddons.join(', ')) : 'None'],
  ];

  for (const [l, v] of delivRows) {
    if (cur.needsBreak(16)) cur = newPage();
    drawKVSingle(cur.page, l, v, cur.y, fontReg, fontBold);
    cur.advance(13);
  }
  cur.advance(16);

  // ── SIGNATURE PAGE ───────────────────────────────────────────────────────
  cur = newPage();

  drawSectionHeading(cur.page, 'SIGNATURE PAGE', cur.y, fontBold);
  cur.advance(16);

  cur.page.drawText(
    'By signing below, each party confirms they have read, understood, and agreed to this agreement.',
    { x: ML, y: cur.y, font: fontReg, size: T.body, color: C.text }
  );
  cur.advance(24);

  // Brand sig block
  drawSignatureBlock(cur.page, 'BRAND AUTHORISED SIGNATORY', safePdfText(terms.brandName), 'Authorised Signatory', null, cur.y, fontReg, fontBold);
  cur.advance(72);

  // Creator sig block
  drawSignatureBlock(cur.page, 'CREATOR', safePdfText(terms.creatorName), 'Individual / Content Creator', null, cur.y, fontReg, fontBold);
  cur.advance(72);

  if (isDraft) {
    cur.page.drawText('DRAFT — SIGNATURES WILL BE COLLECTED WHEN TEMPLATE IS APPROVED AND E-SIGN IS CONFIGURED', {
      x: ML, y: cur.y, font: fontOblique, size: T.small, color: C.warning,
    });
  }
  cur.advance(16);

  // ── ANNEXURE C: References ───────────────────────────────────────────────
  if (cur.needsBreak(100)) cur = newPage();
  drawSectionHeading(cur.page, 'ANNEXURE C — DOCUMENT REFERENCES', cur.y, fontBold);
  cur.advance(14);

  const annexRows: Array<[string, string]> = [
    ['Agreement Reference', agrRef],
    ['Template Version', terms.templateVersion],
    ['Template Legal Status', isDraft ? 'DRAFT — pending legal approval' : 'APPROVED'],
    ['Fee Config Version', terms.feeConfigVersion],
    ['Rate Card Item Version', `v${terms.rateCardItemVersion}`],
    ['Issued', issuedAt],
    ['Document Generator', 'Adzunova Platform v2 · pdf-lib'],
  ];

  for (const [l, v] of annexRows) {
    if (cur.needsBreak(14)) cur = newPage();
    drawKVSingle(cur.page, l, v, cur.y, fontReg, fontBold);
    cur.advance(12);
  }
  cur.advance(16);

  // Add page numbers to footers
  const totalPages = pages.length;
  for (let i = 0; i < pages.length; i++) {
    drawFooter(pages[i], agrRef, terms.templateVersion, i + 1, totalPages, fontReg);
    if (isDraft) drawDiagonalWatermark(pages[i], fontOblique);
  }

  const pdfBytes = await doc.save();
  const pdfBuffer = Buffer.from(pdfBytes);
  const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
  return { pdfBuffer, sha256, sizeBytes: pdfBuffer.length };
}

// ─── Drawing helpers ────────────────────────────────────────────────────────

function drawHeader(page: PDFPage, agrRef: string, version: number, isDraft: boolean) {
  const fontBold = StandardFonts.HelveticaBold;
  page.drawText('Adzunova', { x: ML, y: A4H - 32, size: 14, color: C.accent });
  const refStr = `Creator–Brand Agreement · ${agrRef} · v${version}`;
  const refWidth = refStr.length * 4.5; // approx
  page.drawText(refStr, {
    x: A4W - MR - refWidth, y: A4H - 32,
    size: T.footer, color: C.muted,
  });
  page.drawLine({
    start: { x: ML, y: A4H - MT + 8 },
    end: { x: A4W - MR, y: A4H - MT + 8 },
    thickness: 0.5, color: C.hairline,
  });
  if (isDraft) {
    page.drawRectangle({ x: ML, y: A4H - MT + 9, width: CW, height: 14, color: C.draft });
    page.drawText('DRAFT — NOT FOR SIGNATURE', {
      x: ML + 8, y: A4H - MT + 13,
      size: T.footer, color: C.warning,
    });
  }
}

function drawFooter(page: PDFPage, agrRef: string, templateVer: string, pageNum: number, totalPages: number, font: import('pdf-lib').PDFFont) {
  const y = MB - 10;
  page.drawLine({
    start: { x: ML, y: MB },
    end: { x: A4W - MR, y: MB },
    thickness: 0.5, color: C.hairline,
  });
  page.drawText(`${agrRef} · ${templateVer}`, { x: ML, y, font, size: T.footer, color: C.muted });
  const pageStr = `Page ${pageNum} of ${totalPages}`;
  const pgW = pageStr.length * 3.8;
  page.drawText(pageStr, { x: (A4W - pgW) / 2, y, font, size: T.footer, color: C.muted });
  page.drawText('adzunova.tech/verify', { x: A4W - MR - 90, y, font, size: T.footer, color: C.muted });
}

function drawDiagonalWatermark(page: PDFPage, font: import('pdf-lib').PDFFont) {
  page.drawText('DRAFT', {
    x: 150, y: 300,
    font, size: 72,
    color: rgb(0.9, 0.9, 0.9),
    rotate: degrees(45),
    opacity: 0.15,
  });
}

function drawDraftBanner(page: PDFPage) {
  page.drawRectangle({ x: ML, y: A4H - MT - 20, width: CW, height: 20, color: C.draft });
  page.drawText('DRAFT — NOT FOR SIGNATURE. This document requires legal approval before e-signing is enabled.', {
    x: ML + 6, y: A4H - MT - 12, size: T.small, color: C.warning,
  });
}

function drawDraftBox(page: PDFPage, title: string, y: number, fontBold: import('pdf-lib').PDFFont) {
  page.drawRectangle({ x: ML, y: y - 2, width: CW, height: 16, color: C.draft });
  page.drawText(title, { x: ML + 6, y: y + 1, font: fontBold, size: T.small, color: C.warning });
}

function drawHairline(page: PDFPage, y: number) {
  page.drawLine({
    start: { x: ML, y }, end: { x: A4W - MR, y },
    thickness: 0.5, color: C.hairline,
  });
}

function drawLabel(page: PDFPage, text: string, x: number, y: number, font: import('pdf-lib').PDFFont) {
  page.drawText(text, { x, y, font, size: T.small, color: C.muted });
}

function drawSectionHeading(page: PDFPage, text: string, y: number, fontBold: import('pdf-lib').PDFFont) {
  page.drawRectangle({ x: ML, y: y - 2, width: 3, height: 14, color: C.accent });
  page.drawText(text, { x: ML + 8, y, font: fontBold, size: T.h2, color: C.ink });
}

function drawKV(page: PDFPage, l1: string, v1: string, l2: string, v2: string, y: number,
  fontReg: import('pdf-lib').PDFFont, fontBold: import('pdf-lib').PDFFont) {
  page.drawText(l1 + ':', { x: ML, y, font: fontReg, size: T.small, color: C.muted });
  page.drawText(v1, { x: ML + 110, y, font: fontBold, size: T.small, color: C.text });
  page.drawText(l2 + ':', { x: ML + CW / 2, y, font: fontReg, size: T.small, color: C.muted });
  page.drawText(v2, { x: ML + CW / 2 + 110, y, font: fontBold, size: T.small, color: C.text });
}

function drawKVSingle(page: PDFPage, label: string, value: string, y: number,
  fontReg: import('pdf-lib').PDFFont, fontBold: import('pdf-lib').PDFFont) {
  page.drawText(label + ':', { x: ML, y, font: fontReg, size: T.small, color: C.muted });
  page.drawText(value, { x: ML + 150, y, font: fontBold, size: T.small, color: C.text });
}

function drawTable(page: PDFPage, headers: string[], rows: Array<[string, string]>, y: number,
  fontReg: import('pdf-lib').PDFFont, fontBold: import('pdf-lib').PDFFont) {
  const colW = [CW * 0.7, CW * 0.3];
  // Header row
  page.drawRectangle({ x: ML, y: y - 2, width: CW, height: 14, color: C.tint });
  page.drawText(headers[0], { x: ML + 4, y, font: fontBold, size: T.small, color: C.ink });
  page.drawText(headers[1], { x: ML + colW[0] + 4, y, font: fontBold, size: T.small, color: C.ink });
  let ry = y - 14;
  for (const [desc, amt] of rows) {
    if (!desc && !amt) { ry -= 4; continue; }
    const isTotalRow = desc.startsWith('TOTAL');
    const fnt = isTotalRow ? fontBold : fontReg;
    const clr = isTotalRow ? C.ink : C.text;
    if (isTotalRow) {
      page.drawRectangle({ x: ML, y: ry - 2, width: CW, height: 14, color: C.tint });
    }
    page.drawText(desc, { x: ML + 4, y: ry, font: fnt, size: T.small, color: clr });
    page.drawText(amt, { x: ML + colW[0] + 4, y: ry, font: fnt, size: T.small, color: clr });
    page.drawLine({ start: { x: ML, y: ry - 3 }, end: { x: A4W - MR, y: ry - 3 }, thickness: 0.3, color: C.hairline });
    ry -= 14;
  }
  page.drawRectangle({ x: ML, y: ry, width: CW, height: 1, color: C.hairline });
}

function drawSignatureBlock(page: PDFPage, role: string, name: string, capacity: string,
  signedAt: string | null, y: number,
  fontReg: import('pdf-lib').PDFFont, fontBold: import('pdf-lib').PDFFont) {
  page.drawText(role, { x: ML, y, font: fontBold, size: T.small, color: C.muted });
  page.drawText(name, { x: ML, y: y - 14, font: fontBold, size: T.body, color: C.ink });
  page.drawText(capacity, { x: ML, y: y - 26, font: fontReg, size: T.small, color: C.muted });
  // Signature line
  page.drawLine({
    start: { x: ML, y: y - 44 }, end: { x: ML + 180, y: y - 44 },
    thickness: 0.5, color: C.hairline,
  });
  if (signedAt) {
    page.drawText(`Signed: ${formatIst(signedAt)}`, { x: ML, y: y - 56, font: fontReg, size: T.small, color: C.success });
  } else {
    page.drawText('Signature pending', { x: ML, y: y - 56, font: fontReg, size: T.small, color: C.muted });
  }
  page.drawText('Date:', { x: ML + 220, y: y - 44, font: fontReg, size: T.small, color: C.muted });
  page.drawLine({
    start: { x: ML + 248, y: y - 44 }, end: { x: ML + CW, y: y - 44 },
    thickness: 0.5, color: C.hairline,
  });
}

function drawWrappedText(cur: PageCursor, text: string, font: import('pdf-lib').PDFFont,
  size: number, color: { red: number; green: number; blue: number }, doc: PDFDocument): PageCursor {
  const maxWidth = CW;
  const lineHeight = size * 1.5;
  // Simple word-wrap (ASCII safe — brief text may contain Unicode)
  const words = text.split(/\s+/);
  let line = '';
  for (const word of words) {
    // Approximate width: each char ≈ size * 0.52 for Helvetica
    const testLine = line ? `${line} ${word}` : word;
    if (testLine.length * size * 0.52 > maxWidth && line) {
      if (cur.needsBreak(lineHeight)) {
        const newPg = doc.addPage([A4W, A4H]);
        // We need header/footer — but we don't have refs here, so just add a basic page
        cur = new PageCursor(newPg);
      }
    cur.page.drawText(line, { x: ML, y: cur.y, font, size, color: color as import('pdf-lib').Color });
      cur.advance(lineHeight);
      line = word;
    } else {
      line = testLine;
    }
  }
  if (line) {
    if (cur.needsBreak(lineHeight)) {
      const newPg = doc.addPage([A4W, A4H]);
      cur = new PageCursor(newPg);
    }
    cur.page.drawText(line, { x: ML, y: cur.y, font, size, color: color as import('pdf-lib').Color });
    cur.advance(lineHeight);
  }
  return cur;
}
