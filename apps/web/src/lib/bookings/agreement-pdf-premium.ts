/**
 * agreement-pdf-premium.ts
 *
 * Content-aware, legal-grade A4 Agreement PDF generator using pdf-lib + @pdf-lib/fontkit.
 * - Embedded Noto Sans (Regular / Bold / Italic, subsetted) with full ₹ (U+20B9) support
 * - Embedded official Adzunova logo in running header + subtle ADZUNOVA background watermark
 * - Brand logo in Page 1 Brand Party block (with polished initials fallback)
 * - Measured cells & dynamic text wrapping (zero column overlaps)
 * - Natural flow pagination (2–3 compact pages for standard bookings, unlimited for long briefs)
 * - Single compact status badge ("Draft · Not for Signature" / "Pending Signatures" / "Signed")
 * - Actual signing deadline in IST, Indian rupee grouping (₹1,00,000.00), amount in words
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, PDFFont, PDFImage, PDFName, PDFPage, PDFString, rgb, degrees } from 'pdf-lib';
import {
  formatIst,
  formatDateOnly,
  formatRupees,
  amountInWords,
  readQuoteRupees,
  seqFromId,
  friendlyAgreementRef,
  friendlyBookingRef,
} from './agreement-format';
import type { AgreementTermsSnapshot } from './agreement-pdf';
import { loadOperatorSnapshot } from './operator-config';

// ─── Colour Palette (high contrast, grayscale-legible) ───────────────────────
const C = {
  ink:      rgb(0.059, 0.090, 0.165), // #0F172A
  text:     rgb(0.122, 0.161, 0.216), // #1F2937
  muted:    rgb(0.392, 0.455, 0.545), // #64748B
  hairline: rgb(0.860, 0.890, 0.925), // #DBE2EC
  tint:     rgb(0.968, 0.976, 0.988), // #F7F9FC
  accent:   rgb(0.243, 0.388, 0.871), // #3E63DE
  success:  rgb(0.016, 0.471, 0.341), // #047857
  successBg:rgb(0.925, 0.976, 0.957), // #ECF9F4
  warning:  rgb(0.680, 0.330, 0.030), // #AD5408
  warningBg:rgb(0.996, 0.953, 0.863), // #FEF3DC
  white:    rgb(1, 1, 1),
  wm:       rgb(0.82, 0.85, 0.90),    // subtle low-contrast watermark
};

// ─── A4 Geometry (pt, 72 dpi: 595.28 × 841.89) ─────────────────────────────
const A4W = 595.28;
const A4H = 841.89;
const ML  = 52;    // ~18.3 mm
const MR  = 52;
const MT  = 64;    // header reserved
const MB  = 48;    // footer reserved
const CW  = A4W - ML - MR; // 491.28 pt

const T = {
  title:  20,
  h2:     10.5,
  body:   9.8,
  small:  8.5,
  label:  7.8,
  footer: 7.5,
};

// ─── Asset Loaders (cached per process, works from root or apps/web cwd) ────
let cachedFontBytes: { regular: Buffer; bold: Buffer; italic: Buffer } | null = null;
let cachedAdzunovaLogo: Buffer | null | undefined = undefined;

function resolveWebAssetPath(...segments: string[]): string | null {
  const candidates = [
    path.resolve(/*turbopackIgnore: true*/ process.cwd(), ...segments),
    path.resolve(/*turbopackIgnore: true*/ process.cwd(), 'apps', 'web', ...segments),
  ];
  for (const p of candidates) {
    if (fs.existsSync(/*turbopackIgnore: true*/ p)) return p;
  }
  return null;
}

function loadFontBytes(): { regular: Buffer; bold: Buffer; italic: Buffer } {
  if (cachedFontBytes) return cachedFontBytes;
  const regPath = resolveWebAssetPath('assets', 'fonts', 'NotoSans-Regular.ttf');
  const boldPath = resolveWebAssetPath('assets', 'fonts', 'NotoSans-Bold.ttf');
  const italicPath = resolveWebAssetPath('assets', 'fonts', 'NotoSans-Italic.ttf');
  if (!regPath || !boldPath || !italicPath) {
    throw new Error('Bundled NotoSans font files not found in apps/web/assets/fonts/');
  }
  cachedFontBytes = {
    regular: fs.readFileSync(/*turbopackIgnore: true*/ regPath),
    bold: fs.readFileSync(/*turbopackIgnore: true*/ boldPath),
    italic: fs.readFileSync(/*turbopackIgnore: true*/ italicPath),
  };
  return cachedFontBytes;
}

function loadAdzunovaLogoBytes(): Buffer | null {
  if (cachedAdzunovaLogo !== undefined) return cachedAdzunovaLogo;
  const logoPath = resolveWebAssetPath('public', 'favicon', 'logo', 'android-chrome-192x192.png');
  cachedAdzunovaLogo = logoPath ? fs.readFileSync(/*turbopackIgnore: true*/ logoPath) : null;
  return cachedAdzunovaLogo;
}

/**
 * Normalize text for embedded NotoSans font.
 * Preserves ₹ (U+20B9), •, –, —, Latin, and Devanagari; strips control chars and unsupported emojis.
 */
function sanitizeText(input: string, font: PDFFont): string {
  const cleaned = input.replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
  let out = '';
  for (const ch of cleaned) {
    try {
      font.encodeText(ch);
      out += ch;
    } catch {
      // Replace unsupported glyph (e.g. color emoji) safely
      out += ' ';
    }
  }
  return out.replace(/\s{2,}/g, ' ').trim();
}

/**
 * Wrap text to fit strictly within `maxWidth` using `font.widthOfTextAtSize()`.
 */
function wrapTextByWidth(text: string, font: PDFFont, size: number, maxWidth: number): string[] {
  const safe = sanitizeText(text, font);
  if (!safe) return [''];
  const words = safe.split(' ');
  const lines: string[] = [];
  let current = '';

  const pushLongWord = (word: string) => {
    let chunk = '';
    for (const ch of word) {
      const next = chunk + ch;
      if (font.widthOfTextAtSize(next, size) > maxWidth && chunk) {
        lines.push(chunk);
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    if (chunk) current = chunk;
  };

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
      current = candidate;
    } else if (!current) {
      pushLongWord(word);
    } else {
      lines.push(current);
      if (font.widthOfTextAtSize(word, size) <= maxWidth) {
        current = word;
      } else {
        current = '';
        pushLongWord(word);
      }
    }
  }
  if (current) lines.push(current);
  return lines.length > 0 ? lines : [''];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'BR';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export interface GenerateAgreementPdfParams {
  agreementId: string;
  terms: AgreementTermsSnapshot;
  generatedAtIso: string;
  expiresAtIso?: string | null;
  templateLegalStatus?: 'DRAFT' | 'LEGAL_REVIEW' | 'APPROVED';
  issuanceMode?: 'FIRST_PARTY_TYPED' | 'EXTERNAL_PROVIDER' | null;
  brandSignedAt?: string | null;
  creatorSignedAt?: string | null;
  brandSignatureDetails?: {
    typedName?: string | null;
    place?: string | null;
    signedAt?: string | null;
    method?: string | null;
  } | null;
  creatorSignatureDetails?: {
    typedName?: string | null;
    place?: string | null;
    signedAt?: string | null;
    method?: string | null;
  } | null;
  brandLogoPng?: Buffer | null;
}

export async function generatePremiumAgreementPdf(
  params: GenerateAgreementPdfParams
): Promise<{ pdfBuffer: Buffer; sha256: string; sizeBytes: number }> {
  const {
    agreementId,
    terms,
    generatedAtIso,
    expiresAtIso,
    templateLegalStatus = 'DRAFT',
    issuanceMode = null,
    brandSignedAt = null,
    creatorSignedAt = null,
    brandSignatureDetails = null,
    creatorSignatureDetails = null,
    brandLogoPng = null,
  } = params;

  const isFirstPartyIssued = issuanceMode === 'FIRST_PARTY_TYPED';
  const isDraft = !isFirstPartyIssued && templateLegalStatus !== 'APPROVED';
  const isFullySigned = Boolean(brandSignedAt && creatorSignedAt);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);

  const year = new Date(generatedAtIso).getFullYear() || new Date().getFullYear();
  const seq = seqFromId(agreementId);
  const agrRef = friendlyAgreementRef(year, seq);
  const bkgRef = friendlyBookingRef(year, seqFromId(terms.bookingId));
  const issuedAt = formatIst(generatedAtIso);
  const deadlineStr = expiresAtIso ? formatIst(expiresAtIso) : '5 days from issuance';

  doc.setTitle(`Adzunova Agreement ${agrRef}`);
  doc.setAuthor('Adzunova');
  doc.setSubject(`Creator-Brand Collaboration Agreement ${agrRef}`);
  doc.setLanguage('en-IN');
  doc.setCreator('Adzunova Platform');
  doc.setProducer('pdf-lib');

  const fontBytes = loadFontBytes();
  const fontReg = await doc.embedFont(fontBytes.regular, { subset: true });
  const fontBold = await doc.embedFont(fontBytes.bold, { subset: true });
  const fontItalic = await doc.embedFont(fontBytes.italic, { subset: true });

  let adzLogoImg: PDFImage | null = null;
  const adzBytes = loadAdzunovaLogoBytes();
  if (adzBytes) {
    try {
      adzLogoImg = await doc.embedPng(adzBytes);
    } catch {
      adzLogoImg = null;
    }
  }

  let brandLogoImg: PDFImage | null = null;
  if (brandLogoPng && brandLogoPng.length > 0) {
    try {
      brandLogoImg = await doc.embedPng(brandLogoPng);
    } catch {
      brandLogoImg = null;
    }
  }

  // Quote values with ₹ and Indian grouping
  const qs = terms.quoteSnapshot || {};
  const bd = (qs.breakdown as Record<string, unknown> | undefined) ?? qs;
  const totalBrandPayable = readQuoteRupees(qs, 'totalBrandPayable');
  const creatorNetPayout  = readQuoteRupees(qs, 'creatorNetPayout');
  const basePrice         = readQuoteRupees(qs, 'basePrice');
  const addonsTotal       = readQuoteRupees(qs, 'addonsTotal');
  const brandFee          = readQuoteRupees(qs, 'brandFeeAmount');
  const gstAmount         = readQuoteRupees(qs, 'gstAmount');
  const commissionVal = typeof bd['commissionAmount'] === 'number' ? bd['commissionAmount'] : 0;
  const creatorFeeStr = commissionVal > 0 ? `- ${formatRupees(commissionVal)}` : null;

  // Scope metadata from immutable quoteSnapshot (only rendered when present)
  const snapPlatform = typeof bd['platform'] === 'string' ? bd['platform'] : null;
  const snapFormat = typeof bd['contentFormat'] === 'string' ? bd['contentFormat'] : null;
  const snapPublish = typeof bd['publishOnMyChannel'] === 'boolean'
    ? (bd['publishOnMyChannel'] ? 'Creator publishes on own channel' : 'Deliver files only')
    : null;
  const snapScriptApproval = typeof bd['scriptApprovalRequired'] === 'boolean'
    ? (bd['scriptApprovalRequired'] ? 'Required before production' : 'Not required')
    : null;

  const totalNumeric = (() => {
    const v = bd['totalBrandPayable'];
    return typeof v === 'number' ? v : 0;
  })();
  const amtWords = amountInWords(Math.round(totalNumeric * 100));

  // ─── Flow Pagination Engine ───────────────────────────────────────────────
  const pages: PDFPage[] = [];
  let page!: PDFPage;
  let y = 0;

  function startNewPage(): PDFPage {
    const p = doc.addPage([A4W, A4H]);
    pages.push(p);
    page = p;
    // 1. Subtle low-contrast ADZUNOVA background watermark (drawn first, behind text)
    drawAdzunovaWatermark(p, fontBold);
    // 2. Compact running header
    drawHeader(p, adzLogoImg, agrRef, terms.agreementVersion, fontBold, fontReg);
    y = A4H - MT;
    return p;
  }

  function remaining(): number {
    return y - MB;
  }

  function ensureSpace(pts: number): void {
    if (remaining() < pts) {
      startNewPage();
    }
  }

  function drawSectionHeading(title: string, minFollowingSpace = 36): void {
    ensureSpace(26 + minFollowingSpace);
    page.drawRectangle({ x: ML, y: y - 11, width: 3, height: 12, color: C.accent });
    page.drawText(sanitizeText(title, fontBold), {
      x: ML + 8,
      y: y - 10,
      font: fontBold,
      size: T.h2,
      color: C.ink,
    });
    y -= 25;
  }

  function drawHairline(spaceAfter = 12): void {
    page.drawLine({
      start: { x: ML, y },
      end: { x: A4W - MR, y },
      thickness: 0.6,
      color: C.hairline,
    });
    y -= spaceAfter;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // PAGE 1 — AGREEMENT SUMMARY
  // ═══════════════════════════════════════════════════════════════════════════
  startNewPage();

  // Title + single compact status badge on top-right
  const badgeText = isFullySigned
    ? 'Signed'
    : isDraft
      ? 'Draft · Not for Signature'
      : 'Pending Signatures';
  const badgeFg = isFullySigned ? C.success : isDraft ? C.warning : C.accent;
  const badgeBg = isFullySigned ? C.successBg : isDraft ? C.warningBg : C.tint;
  const badgeW = fontBold.widthOfTextAtSize(badgeText, T.label) + 14;
  const badgeH = 16;

  page.drawRectangle({
    x: A4W - MR - badgeW,
    y: y - 12,
    width: badgeW,
    height: badgeH,
    color: badgeBg,
    borderColor: badgeFg,
    borderWidth: 0.6,
  });
  page.drawText(badgeText, {
    x: A4W - MR - badgeW + 7,
    y: y - 7,
    font: fontBold,
    size: T.label,
    color: badgeFg,
  });

  // Document Title (wrapped safely so it never touches the badge)
  const titleMaxW = CW - badgeW - 16;
  const titleLines = wrapTextByWidth('Creator–Brand Collaboration Agreement', fontBold, T.title, titleMaxW);
  for (let i = 0; i < titleLines.length; i++) {
    page.drawText(titleLines[i], { x: ML, y: y - 14, font: fontBold, size: T.title, color: C.ink });
    y -= i === titleLines.length - 1 ? 28 : 24;
  }

  // Reference & issuance line (clear 6-8pt gap below last title line)
  const metaLine = `${agrRef}  ·  Version ${terms.agreementVersion}  ·  Issued ${issuedAt}`;
  page.drawText(sanitizeText(metaLine, fontReg), {
    x: ML,
    y,
    font: fontReg,
    size: T.small,
    color: C.muted,
  });
  y -= 14;
  drawHairline(14);

  // ─── Parties Block (Brand Logo / Initials + Creator) ──────────────────────
  const halfW = (CW - 16) / 2;
  const rightX = ML + halfW + 16;
  const logoBoxSize = 30;

  page.drawText('BRAND PARTY', { x: ML, y, font: fontBold, size: T.label, color: C.muted });
  page.drawText('CREATOR PARTY', { x: rightX, y, font: fontBold, size: T.label, color: C.muted });
  y -= 10;

  // Draw Brand Logo (aspect-preserved) or initials fallback
  const logoTopY = y;
  if (brandLogoImg) {
    page.drawRectangle({
      x: ML,
      y: logoTopY - logoBoxSize,
      width: logoBoxSize,
      height: logoBoxSize,
      color: C.white,
      borderColor: C.hairline,
      borderWidth: 0.6,
    });
    const dims = brandLogoImg.scaleToFit(logoBoxSize - 4, logoBoxSize - 4);
    page.drawImage(brandLogoImg, {
      x: ML + (logoBoxSize - dims.width) / 2,
      y: logoTopY - logoBoxSize + (logoBoxSize - dims.height) / 2,
      width: dims.width,
      height: dims.height,
    });
  } else {
    page.drawRectangle({
      x: ML,
      y: logoTopY - logoBoxSize,
      width: logoBoxSize,
      height: logoBoxSize,
      color: C.tint,
      borderColor: C.hairline,
      borderWidth: 0.6,
    });
    const initials = getInitials(terms.brandName);
    const iw = fontBold.widthOfTextAtSize(initials, 10);
    page.drawText(initials, {
      x: ML + (logoBoxSize - iw) / 2,
      y: logoTopY - logoBoxSize / 2 - 3.5,
      font: fontBold,
      size: 10,
      color: C.accent,
    });
  }

  const brandTextX = ML + logoBoxSize + 8;
  const brandTextMaxW = halfW - logoBoxSize - 8;
  const brandLines = wrapTextByWidth(terms.brandName, fontBold, T.body, brandTextMaxW);
  const creatorLines = wrapTextByWidth(terms.creatorName, fontBold, T.body, halfW);

  const brandEvidence = terms.brandDetails?.verificationEvidence ?? 'Business details as submitted by Brand';
  const creatorEvidence = terms.creatorDetails?.verificationEvidence ?? 'Instagram handle ownership verified via API';

  let by = logoTopY - 9;
  for (const bl of brandLines) {
    page.drawText(bl, { x: brandTextX, y: by, font: fontBold, size: T.body, color: C.ink });
    by -= 12;
  }
  page.drawText(sanitizeText(brandEvidence, fontItalic), {
    x: brandTextX,
    y: by,
    font: fontItalic,
    size: T.label,
    color: C.muted,
  });
  by -= 12;

  let cy = logoTopY - 9;
  for (const cl of creatorLines) {
    page.drawText(cl, { x: rightX, y: cy, font: fontBold, size: T.body, color: C.ink });
    cy -= 12;
  }
  page.drawText(sanitizeText(creatorEvidence, fontItalic), {
    x: rightX,
    y: cy,
    font: fontItalic,
    size: T.label,
    color: C.muted,
  });
  cy -= 12;

  y = Math.min(logoTopY - logoBoxSize, by, cy) - 10;
  drawHairline(12);

  // ─── Key Terms at a Glance (F-02: no Pricing:NEGOTIABLE; F-03: no internal codes) ──
  page.drawText('KEY TERMS AT A GLANCE', { x: ML, y, font: fontBold, size: T.label, color: C.muted });
  y -= 14;

  const colGap = 16;
  const cellW = (CW - colGap) / 2;
  const labelW = 82;
  const valW = cellW - labelW - 6;

  // Check if Deliverable title fits comfortably in half-column; if wide, give it a full-width row!
  const delivValLinesHalf = wrapTextByWidth(terms.itemTitle, fontBold, T.small, valW);
  const useFullWidthDeliv = delivValLinesHalf.length > 1;

  const drawMeasuredPairRow = (
    l1: string, v1: string,
    l2: string, v2: string
  ) => {
    const v1Lines = wrapTextByWidth(v1, fontBold, T.small, valW);
    const v2Lines = wrapTextByWidth(v2, fontBold, T.small, valW);
    const rowLines = Math.max(v1Lines.length, v2Lines.length);
    const rowH = rowLines * 11.5 + 5;
    ensureSpace(rowH);

    const x2 = ML + cellW + colGap;
    page.drawText(`${l1}:`, { x: ML, y, font: fontReg, size: T.small, color: C.muted });
    v1Lines.forEach((line, idx) => {
      page.drawText(line, { x: ML + labelW, y: y - idx * 11.5, font: fontBold, size: T.small, color: C.text });
    });

    page.drawText(`${l2}:`, { x: x2, y, font: fontReg, size: T.small, color: C.muted });
    v2Lines.forEach((line, idx) => {
      page.drawText(line, { x: x2 + labelW, y: y - idx * 11.5, font: fontBold, size: T.small, color: C.text });
    });
    y -= rowH;
  };

  const drawMeasuredFullRow = (label: string, val: string) => {
    const fullValW = CW - labelW - 6;
    const vLines = wrapTextByWidth(val, fontBold, T.small, fullValW);
    const rowH = vLines.length * 11.5 + 5;
    ensureSpace(rowH);
    page.drawText(`${label}:`, { x: ML, y, font: fontReg, size: T.small, color: C.muted });
    vLines.forEach((line, idx) => {
      page.drawText(line, { x: ML + labelW, y: y - idx * 11.5, font: fontBold, size: T.small, color: C.text });
    });
    y -= rowH;
  };

  if (useFullWidthDeliv) {
    drawMeasuredFullRow('Deliverable', terms.itemTitle);
    drawMeasuredPairRow(
      'Quantity', String(terms.quantity),
      'Delivery Date', `${formatDateOnly(terms.deliveryDate)} (IST)`
    );
    drawMeasuredPairRow(
      'Revisions', terms.revisionLimit !== null ? String(terms.revisionLimit) : 'Per rate-card',
      'Add-ons', terms.selectedAddons.length > 0 ? terms.selectedAddons.join(', ') : 'None'
    );
  } else {
    drawMeasuredPairRow('Deliverable', terms.itemTitle, 'Quantity', String(terms.quantity));
    drawMeasuredPairRow(
      'Delivery Date', `${formatDateOnly(terms.deliveryDate)} (IST)`,
      'Revisions', terms.revisionLimit !== null ? String(terms.revisionLimit) : 'Per rate-card'
    );
    drawMeasuredPairRow(
      'Add-ons', terms.selectedAddons.length > 0 ? terms.selectedAddons.join(', ') : 'None',
      'Signing Deadline', deadlineStr
    );
  }
  if (useFullWidthDeliv) {
    drawMeasuredFullRow('Signing Deadline', deadlineStr);
  }

  y -= 4;
  drawHairline(10);

  // ─── Platform Operator & Udyam Registration Block (A-01) ──────────────────
  const op = terms.operatorSnapshot ?? loadOperatorSnapshot();
  ensureSpace(64);
  page.drawText('PLATFORM OPERATOR & UDYAM REGISTRATION', {
    x: ML,
    y,
    font: fontBold,
    size: T.label,
    color: C.muted,
  });
  y -= 12;

  const opBoxH = op.legalName || op.registeredAddress ? 54 : 38;
  page.drawRectangle({
    x: ML,
    y: y - opBoxH,
    width: CW,
    height: opBoxH,
    color: C.tint,
    borderColor: C.hairline,
    borderWidth: 0.5,
  });

  const opLine1Parts = [
    `Enterprise: ${op.udyamEnterpriseName}`,
    `Udyam Reg: ${op.udyamRegistrationNumber}`,
    op.udyamClassificationLabel,
    op.udyamMajorActivityLabel,
  ];
  page.drawText(sanitizeText(opLine1Parts.join('  ·  '), fontBold), {
    x: ML + 8,
    y: y - 13,
    font: fontBold,
    size: T.label,
    color: C.ink,
  });

  // Optional confirmed operator legal fields (omitted when unconfigured)
  const extraOpParts: string[] = [];
  if (op.legalName) extraOpParts.push(op.legalName);
  if (op.entityType) extraOpParts.push(op.entityType);
  if (op.gstin) extraOpParts.push(`GSTIN: ${op.gstin}`);
  if (op.cin) extraOpParts.push(`CIN: ${op.cin}`);
  if (op.registeredAddress) extraOpParts.push(op.registeredAddress);

  if (extraOpParts.length > 0) {
    page.drawText(sanitizeText(extraOpParts.join(' · '), fontReg), {
      x: ML + 8,
      y: y - 25,
      font: fontReg,
      size: T.label,
      color: C.text,
    });
  }

  const roleNoteY = extraOpParts.length > 0 ? y - 38 : y - 26;
  const roleStr =
    op.roleStatus === 'APPROVED' && op.approvedRoleText
      ? op.approvedRoleText
      : 'Operator role & liability: pending counsel approval (A-01)';
  page.drawText(sanitizeText(roleStr, fontItalic), {
    x: ML + 8,
    y: roleNoteY,
    font: fontItalic,
    size: T.label,
    color: C.muted,
  });

  // Clickable "Verify on Udyam Portal" link preserving exact query string (+ and =)
  if (op.udyamVerificationUrl) {
    const linkLabel = 'Verify on Udyam Portal';
    const lw = fontBold.widthOfTextAtSize(linkLabel, T.label);
    const lx = ML + CW - lw - 10;
    const ly = roleNoteY;
    page.drawText(linkLabel, {
      x: lx,
      y: ly,
      font: fontBold,
      size: T.label,
      color: C.accent,
    });
    const linkAnnot = doc.context.obj({
      Type: 'Annot',
      Subtype: 'Link',
      Rect: [lx - 2, ly - 3, lx + lw + 2, ly + 10],
      Border: [0, 0, 0],
      A: {
        Type: 'Action',
        S: 'URI',
        URI: PDFString.of(op.udyamVerificationUrl),
      },
    });
    const linkRef = doc.context.register(linkAnnot);
    page.node.addAnnot(linkRef);
  }

  y -= opBoxH + 10;
  drawHairline(10);

  // ─── Agreement Value Summary Cards (Stacked Label above Amount) ───────────
  ensureSpace(78);
  page.drawText('AGREEMENT VALUE', { x: ML, y, font: fontBold, size: T.label, color: C.muted });
  y -= 10;

  const cardW = (CW - 12) / 2;
  const cardH = 44;
  // Left Card: Brand Total
  page.drawRectangle({
    x: ML,
    y: y - cardH,
    width: cardW,
    height: cardH,
    color: C.tint,
    borderColor: C.hairline,
    borderWidth: 0.6,
  });
  page.drawText('Brand Total (incl. platform fee & GST)', {
    x: ML + 10,
    y: y - 14,
    font: fontReg,
    size: T.label,
    color: C.muted,
  });
  page.drawText(sanitizeText(totalBrandPayable, fontBold), {
    x: ML + 10,
    y: y - 32,
    font: fontBold,
    size: 13,
    color: C.ink,
  });

  // Right Card: Creator Net Payout
  const card2X = ML + cardW + 12;
  page.drawRectangle({
    x: card2X,
    y: y - cardH,
    width: cardW,
    height: cardH,
    color: C.tint,
    borderColor: C.hairline,
    borderWidth: 0.6,
  });
  page.drawText('Creator Net Payout (before tax deductions)', {
    x: card2X + 10,
    y: y - 14,
    font: fontReg,
    size: T.label,
    color: C.muted,
  });
  page.drawText(sanitizeText(creatorNetPayout, fontBold), {
    x: card2X + 10,
    y: y - 32,
    font: fontBold,
    size: 13,
    color: C.ink,
  });

  y -= cardH + 10;
  const wordLines = wrapTextByWidth(`In words: ${amtWords}`, fontItalic, T.small, CW);
  for (const wl of wordLines) {
    ensureSpace(12);
    page.drawText(wl, { x: ML, y, font: fontItalic, size: T.small, color: C.muted });
    y -= 12;
  }
  y -= 4;

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. COMMERCIAL TERMS (Flow pagination, right-aligned Amount column)
  // ═══════════════════════════════════════════════════════════════════════════
  drawSectionHeading('1. COMMERCIAL TERMS', 54);

  const drawPricingHeader = () => {
    page.drawRectangle({ x: ML, y: y - 13, width: CW, height: 17, color: C.tint });
    page.drawText('Description', { x: ML + 8, y: y - 9, font: fontBold, size: T.small, color: C.ink });
    const amtHdr = 'Amount (INR)';
    const amtHdrW = fontBold.widthOfTextAtSize(amtHdr, T.small);
    page.drawText(amtHdr, { x: ML + CW - 8 - amtHdrW, y: y - 9, font: fontBold, size: T.small, color: C.ink });
    y -= 18;
  };

  drawPricingHeader();

  const priceRows: Array<[string, string, boolean]> = [
    ['BRAND PAYABLE BREAKDOWN', '', true],
    ['Deliverable base price', basePrice, false],
    ['Add-ons total', addonsTotal, false],
    ['Platform fee (brand-side)', brandFee, false],
    ['GST (tax split & invoicing pending CA confirmation)', gstAmount, false],
    ['TOTAL PAYABLE BY BRAND', totalBrandPayable, true],
    ['CREATOR EARNINGS BREAKDOWN', '', true],
    ['Agreed creator fee', basePrice, false],
    ...(creatorFeeStr ? [['Creator Platform Fee (deducted per quote)', creatorFeeStr, false] as [string, string, boolean]] : []),
    ['TDS / GST TCS (pending CA confirmation)', 'Pending CA confirmation', false],
    ['CREATOR NET PAYOUT (before applicable TDS)', creatorNetPayout, true],
  ];

  for (const [desc, amt, isHighlight] of priceRows) {
    const rowH = 16;
    if (remaining() < rowH) {
      startNewPage();
      drawPricingHeader();
    }
    const fnt = isHighlight ? fontBold : fontReg;
    const clr = isHighlight ? C.ink : C.text;
    if (isHighlight) {
      page.drawRectangle({ x: ML, y: y - 11, width: CW, height: rowH, color: C.tint });
    }
    page.drawText(sanitizeText(desc, fnt), { x: ML + 8, y: y - 7, font: fnt, size: T.small, color: clr });
    const safeAmt = sanitizeText(amt, fnt);
    const amtW = fnt.widthOfTextAtSize(safeAmt, T.small);
    page.drawText(safeAmt, { x: ML + CW - 8 - amtW, y: y - 7, font: fnt, size: T.small, color: clr });
    page.drawLine({
      start: { x: ML, y: y - 12 },
      end: { x: A4W - MR, y: y - 12 },
      thickness: 0.4,
      color: C.hairline,
    });
    y -= rowH;
  }
  y -= 6;
  const currencyNote = 'Currency & Tax Basis (D-04): All amounts are in Indian Rupees (INR). Brand Total is tax-inclusive; Creator Net Payout is pre-TDS. Verified funding is required before creator work starts (CAPTURED_NO_ROUTE does not unlock work).';
  for (const cn of wrapTextByWidth(currencyNote, fontItalic, T.label, CW)) {
    ensureSpace(11);
    page.drawText(cn, { x: ML, y, font: fontItalic, size: T.label, color: C.muted });
    y -= 11;
  }
  y -= 10;

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. USAGE RIGHTS & STANDARD TERMS
  // ═══════════════════════════════════════════════════════════════════════════
  drawSectionHeading('2. USAGE RIGHTS & STANDARD TERMS', 36);

  const usageLines = wrapTextByWidth(terms.usageRights, fontReg, T.body, CW);
  for (const ul of usageLines) {
    ensureSpace(14);
    page.drawText(ul, { x: ML, y, font: fontReg, size: T.body, color: C.text });
    y -= 14;
  }
  y -= 4;

  const stdClauses = [
    '1. Both parties must e-sign this exact document version before payment or work commences.',
    '2. Any modification to deliverables, pricing, or timeline requires a replacement agreement version and fresh signatures from both parties.',
    '3. Deliverables must conform to the Campaign Brief (Schedule A) and Delivery Schedule (Schedule B).',
  ];
  for (const sc of stdClauses) {
    const scLines = wrapTextByWidth(sc, fontReg, T.body, CW);
    for (const line of scLines) {
      ensureSpace(14);
      page.drawText(line, { x: ML, y, font: fontReg, size: T.body, color: C.text });
      y -= 13.5;
    }
    y -= 2;
  }

  if (isDraft && terms.legalApprovalPendingClauses.length > 0) {
    y -= 4;
    ensureSpace(34);
    page.drawRectangle({ x: ML, y: y - 12, width: CW, height: 16, color: C.warningBg });
    page.drawText('PENDING CLAUSES — LEGAL REVIEW REQUIRED', {
      x: ML + 8,
      y: y - 8,
      font: fontBold,
      size: T.label,
      color: C.warning,
    });
    y -= 20;

    for (const clause of terms.legalApprovalPendingClauses) {
      const cLines = wrapTextByWidth(`• ${clause}`, fontReg, T.small, CW - 12);
      for (const cl of cLines) {
        ensureSpace(12);
        page.drawText(cl, { x: ML + 8, y, font: fontReg, size: T.small, color: C.warning });
        y -= 12;
      }
    }
  }
  y -= 12;

  // ═══════════════════════════════════════════════════════════════════════════
  // SCHEDULE A — CAMPAIGN BRIEF (Complete, Never Truncated)
  // ═══════════════════════════════════════════════════════════════════════════
  drawSectionHeading('SCHEDULE A — CAMPAIGN BRIEF', 28);

  const fullBrief =
    (terms as unknown as { brief?: string }).brief ||
    terms.briefExcerpt ||
    'No brief provided.';

  const briefParagraphs = fullBrief.split(/\n+/).filter((p) => p.trim().length > 0);
  if (briefParagraphs.length === 0) briefParagraphs.push('No brief provided.');

  for (const para of briefParagraphs) {
    const pLines = wrapTextByWidth(para, fontReg, T.body, CW);
    for (const pl of pLines) {
      ensureSpace(14);
      page.drawText(pl, { x: ML, y, font: fontReg, size: T.body, color: C.text });
      y -= 14;
    }
    y -= 4;
  }
  if (terms.structuredBrief && !terms.structuredBrief.isStructuredComplete && isDraft) {
    ensureSpace(14);
    page.drawText('Note (F-06): Structured brief fields (objective, claims/evidence, do/don\'t, disclosures) are incomplete and flagged for review.', {
      x: ML,
      y,
      font: fontItalic,
      size: T.label,
      color: C.warning,
    });
    y -= 12;
  }
  const precedenceNote = 'Order of Precedence (F-08): Operative Agreement clauses prevail over Schedule A Campaign Brief in the event of any conflict.';
  for (const pn of wrapTextByWidth(precedenceNote, fontItalic, T.label, CW)) {
    ensureSpace(11);
    page.drawText(pn, { x: ML, y, font: fontItalic, size: T.label, color: C.muted });
    y -= 11;
  }
  y -= 8;

  // ═══════════════════════════════════════════════════════════════════════════
  // SCHEDULE B — DELIVERABLES & TIMELINE
  // ═══════════════════════════════════════════════════════════════════════════
  drawSectionHeading('SCHEDULE B — DELIVERABLES & TIMELINE', 40);

  const delivRows: Array<[string, string]> = [
    ['Deliverable / Package', terms.itemTitle],
    ...(snapPlatform || snapFormat
      ? [['Platform & Format', [snapPlatform, snapFormat].filter(Boolean).join(' · ')] as [string, string]]
      : []),
    ...(snapPublish ? [['Fulfilment Mode', snapPublish] as [string, string]] : []),
    ...(snapScriptApproval ? [['Script Approval', snapScriptApproval] as [string, string]] : []),
    ['Quantity', String(terms.quantity)],
    ['Target Delivery Date', `${formatDateOnly(terms.deliveryDate)} (IST)`],
    ['Revision Limit', terms.revisionLimit !== null ? String(terms.revisionLimit) : 'Per rate-card terms'],
    ['Selected Add-ons', terms.selectedAddons.length > 0 ? terms.selectedAddons.join(', ') : 'None'],
    ['Signing Deadline', deadlineStr],
  ];

  const schedLabelW = 140;
  for (const [lbl, val] of delivRows) {
    const vLines = wrapTextByWidth(val, fontBold, T.small, CW - schedLabelW - 8);
    const rowH = vLines.length * 12 + 4;
    ensureSpace(rowH);
    page.drawText(`${lbl}:`, { x: ML, y, font: fontReg, size: T.small, color: C.muted });
    vLines.forEach((vl, idx) => {
      page.drawText(vl, { x: ML + schedLabelW, y: y - idx * 12, font: fontBold, size: T.small, color: C.text });
    });
    y -= rowH;
  }
  y -= 12;

  // ═══════════════════════════════════════════════════════════════════════════
  // SIGNATURES & DOCUMENT REFERENCES (Blocks move as indivisible units)
  // ═══════════════════════════════════════════════════════════════════════════
  drawSectionHeading('EXECUTION & SIGNATURES', 90);

  const sigLead = 'By signing below, each party confirms they have read, understood, and agreed to the terms of this agreement.';
  for (const sl of wrapTextByWidth(sigLead, fontReg, T.small, CW)) {
    ensureSpace(12);
    page.drawText(sl, { x: ML, y, font: fontReg, size: T.small, color: C.text });
    y -= 12;
  }
  y -= 8;

  const drawSignatureUnit = (
    roleLabel: string,
    partyName: string,
    capacity: string,
    signedAt: string | null,
    details?: { typedName?: string | null; place?: string | null; signedAt?: string | null; method?: string | null } | null
  ) => {
    const effectiveSignedAt = details?.signedAt ?? signedAt;
    const boxH = effectiveSignedAt ? 78 : 62;
    ensureSpace(boxH + 8);
    page.drawRectangle({
      x: ML,
      y: y - boxH,
      width: CW,
      height: boxH,
      color: C.white,
      borderColor: C.hairline,
      borderWidth: 0.6,
    });
    page.drawText(roleLabel, { x: ML + 10, y: y - 13, font: fontBold, size: T.label, color: C.muted });

    if (effectiveSignedAt) {
      page.drawText('Electronically accepted', {
        x: ML + CW - 125,
        y: y - 13,
        font: fontBold,
        size: T.label,
        color: C.success,
      });
    }

    const displayName = details?.typedName?.trim() ? details.typedName.trim() : partyName;
    const orgContext =
      details?.typedName?.trim() && details.typedName.trim() !== partyName
        ? `${capacity} · ${partyName}`
        : capacity;

    page.drawText(sanitizeText(displayName, fontBold), {
      x: ML + 10,
      y: y - 26,
      font: fontBold,
      size: T.body,
      color: C.ink,
    });
    page.drawText(sanitizeText(orgContext, fontReg), { x: ML + 10, y: y - 37, font: fontReg, size: T.label, color: C.muted });

    if (effectiveSignedAt) {
      const placeStr = details?.place?.trim() ? `Place: ${details.place.trim()} · ` : '';
      page.drawText(sanitizeText(`${placeStr}Date/Time: ${formatIst(effectiveSignedAt)}`, fontBold), {
        x: ML + 10,
        y: y - 51,
        font: fontBold,
        size: T.small,
        color: C.success,
      });
      page.drawText(
        sanitizeText(`Method: Typed electronic acceptance (name & consent) · Ref: ${agrRef} (v${terms.agreementVersion})`, fontReg),
        {
          x: ML + 10,
          y: y - 64,
          font: fontReg,
          size: T.label,
          color: C.muted,
        }
      );
    } else {
      page.drawLine({
        start: { x: ML + 230, y: y - 46 },
        end: { x: ML + CW - 14, y: y - 46 },
        thickness: 0.6,
        color: C.hairline,
      });
      page.drawText(
        isDraft
          ? 'Draft — Signing disabled until template approved'
          : isFirstPartyIssued
            ? 'Awaiting typed electronic acceptance'
            : 'Signature pending',
        {
        x: ML + 230,
        y: y - 56,
        font: fontItalic,
        size: T.label,
        color: C.muted,
      });
    }
    y -= boxH + 8;
  };

  drawSignatureUnit(
    'BRAND AUTHORISED SIGNATORY',
    terms.brandName,
    'Authorised Representative',
    brandSignedAt,
    brandSignatureDetails
  );
  drawSignatureUnit(
    'CREATOR',
    terms.creatorName,
    'Individual / Content Creator',
    creatorSignedAt,
    creatorSignatureDetails
  );

  // Compact Document References footer block
  y -= 10;
  drawSectionHeading('DOCUMENT REFERENCES', 64);

  const refRows: Array<[string, string]> = [
    ['Agreement Reference', agrRef],
    ['Booking Reference', bkgRef],
    [
      'Template & Approval',
      `${terms.templateVersion} (${
        isFullySigned
          ? isFirstPartyIssued
            ? 'SIGNED · Typed Electronic Acceptance'
            : 'SIGNED'
          : isFirstPartyIssued
            ? 'Issued for First-Party Typed Acceptance'
            : isDraft
              ? 'DRAFT — Pending Legal Approval'
              : `APPROVED ${terms.templateApproval?.approvalRef ?? ''}`
      })`,
    ],
    ['Clause Library & Fee Config', `${terms.templateApproval?.clauseLibraryVersion ?? 'cl_v1_2026_11'} · ${terms.feeConfigVersion} · v${terms.rateCardItemVersion}`],
    ['Integrity', 'SHA-256 recorded in private system'],
  ];
  for (const [rl, rv] of refRows) {
    ensureSpace(13);
    page.drawText(`${rl}:`, { x: ML, y, font: fontReg, size: T.small, color: C.muted });
    page.drawText(sanitizeText(rv, fontBold), { x: ML + 140, y, font: fontBold, size: T.small, color: C.text });
    y -= 12.5;
  }

  // ─── Stamp Page Numbers in Running Footers ────────────────────────────────
  const totalPages = pages.length;
  for (let i = 0; i < totalPages; i++) {
    drawFooter(pages[i], agrRef, terms.templateVersion, i + 1, totalPages, fontReg);
  }

  const pdfBytes = await doc.save();
  const pdfBuffer = Buffer.from(pdfBytes);
  const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
  return { pdfBuffer, sha256, sizeBytes: pdfBuffer.length };
}

// ─── Header, Footer, Watermark ──────────────────────────────────────────────

function drawAdzunovaWatermark(page: PDFPage, fontBold: PDFFont): void {
  const text = 'ADZUNOVA';
  const size = 64;
  const w = fontBold.widthOfTextAtSize(text, size);
  page.drawText(text, {
    x: (A4W - w * 0.7) / 2,
    y: A4H * 0.36,
    font: fontBold,
    size,
    color: C.wm,
    rotate: degrees(35),
    opacity: 0.14,
  });
}

function drawHeader(
  page: PDFPage,
  logoImg: PDFImage | null,
  agrRef: string,
  version: number,
  fontBold: PDFFont,
  fontReg: PDFFont
): void {
  const topY = A4H - 30;
  let textStartX = ML;
  if (logoImg) {
    const iconSize = 15;
    page.drawImage(logoImg, {
      x: ML,
      y: topY - 3,
      width: iconSize,
      height: iconSize,
    });
    textStartX = ML + iconSize + 6;
  }
  page.drawText('Adzunova', {
    x: textStartX,
    y: topY,
    font: fontBold,
    size: 12,
    color: C.ink,
  });

  const rightStr = `Creator–Brand Agreement · ${agrRef} · v${version}`;
  const rw = fontReg.widthOfTextAtSize(rightStr, T.footer);
  page.drawText(rightStr, {
    x: A4W - MR - rw,
    y: topY + 2,
    font: fontReg,
    size: T.footer,
    color: C.muted,
  });

  page.drawLine({
    start: { x: ML, y: A4H - 42 },
    end: { x: A4W - MR, y: A4H - 42 },
    thickness: 0.6,
    color: C.hairline,
  });
}

function drawFooter(
  page: PDFPage,
  agrRef: string,
  templateVer: string,
  pageNum: number,
  totalPages: number,
  fontReg: PDFFont
): void {
  const lineY = MB - 14;
  const textY = MB - 25;
  page.drawLine({
    start: { x: ML, y: lineY },
    end: { x: A4W - MR, y: lineY },
    thickness: 0.5,
    color: C.hairline,
  });

  page.drawText(`${agrRef} · ${templateVer}`, {
    x: ML,
    y: textY,
    font: fontReg,
    size: T.footer,
    color: C.muted,
  });

  const pageStr = `Page ${pageNum} of ${totalPages}`;
  const pw = fontReg.widthOfTextAtSize(pageStr, T.footer);
  page.drawText(pageStr, {
    x: (A4W - pw) / 2,
    y: textY,
    font: fontReg,
    size: T.footer,
    color: C.muted,
  });

  const verifyStr = 'Adzunova · Private Agreement';
  const vw = fontReg.widthOfTextAtSize(verifyStr, T.footer);
  page.drawText(verifyStr, {
    x: A4W - MR - vw,
    y: textY,
    font: fontReg,
    size: T.footer,
    color: C.muted,
  });
}
