/**
 * agreement-format.ts
 * Pure formatting utilities for agreement documents.
 * No DB access, no side effects — fully unit-testable.
 */

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000; // UTC+5:30

const MONTH_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Format a date/time string in IST, unambiguous format.
 * e.g. "28 Nov 2026, 11:58 PM IST"
 */
export function formatIst(input: string | Date): string {
  const utc = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(utc.getTime())) return 'Unknown date';
  const ist = new Date(utc.getTime() + IST_OFFSET_MS);
  const day = String(ist.getUTCDate()).padStart(2, '0');
  const month = MONTH_NAMES[ist.getUTCMonth()];
  const year = ist.getUTCFullYear();
  let hours = ist.getUTCHours();
  const mins = String(ist.getUTCMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  hours = hours % 12 || 12;
  return `${day} ${month} ${year}, ${hours}:${mins} ${ampm} IST`;
}

/**
 * Format a date-only string (YYYY-MM-DD) unambiguously.
 * e.g. "12 Dec 2026"
 */
export function formatDateOnly(input: string): string {
  if (!input) return 'Not specified';
  const parts = input.split('-');
  if (parts.length !== 3) return input;
  const [year, month, day] = parts;
  const m = parseInt(month, 10);
  if (m < 1 || m > 12) return input;
  return `${day} ${MONTH_NAMES[m - 1]} ${year}`;
}

/**
 * Format money from integer minor units (paise) with ₹ and Indian grouping.
 * e.g. 247800 → "₹2,478.00"
 */
export function formatMoney(paiseAmount: number): string {
  const rupees = Math.abs(paiseAmount) / 100;
  const sign = paiseAmount < 0 ? '-' : '';
  // Indian grouping: last 3 then groups of 2
  const [intPart, decPart = ''] = rupees.toFixed(2).split('.');
  const formatted = formatIndianGrouping(intPart);
  return `${sign}₹${formatted}.${decPart}`;
}

/**
 * PDF-safe money formatter. Uses "Rs." instead of "₹" because
 * pdf-lib's standard fonts (Helvetica/Times) use WinAnsiEncoding
 * which does not include U+20B9 (₹). Use this everywhere inside PDF generators.
 * e.g. 247800 paise → "Rs. 2,478.00"
 */
export function formatMoneyPdf(paiseAmount: number): string {
  const rupees = Math.abs(paiseAmount) / 100;
  const sign = paiseAmount < 0 ? '-' : '';
  const [intPart, decPart = ''] = rupees.toFixed(2).split('.');
  const formatted = formatIndianGrouping(intPart);
  return `${sign}Rs. ${formatted}.${decPart}`;
}

/**
 * Format a rupee amount already in rupees (not paise).
 * e.g. 2478 → "₹2,478.00"
 */
export function formatRupees(amount: number): string {
  return formatMoney(Math.round(amount * 100));
}

/**
 * PDF-safe version of formatRupees. Uses "Rs." prefix for WinAnsi compatibility.
 * e.g. 2478 → "Rs. 2,478.00"
 */
export function formatRupeesPdf(amount: number): string {
  return formatMoneyPdf(Math.round(amount * 100));
}

function formatIndianGrouping(intStr: string): string {
  if (intStr.length <= 3) return intStr;
  const last3 = intStr.slice(-3);
  const rest = intStr.slice(0, -3);
  const groups: string[] = [];
  for (let i = rest.length; i > 0; i -= 2) {
    groups.unshift(rest.slice(Math.max(0, i - 2), i));
  }
  return [...groups, last3].join(',');
}

/**
 * Amount in words for en-IN (crore/lakh aware, paise).
 * e.g. 247800 paise → "Rupees Two Thousand Four Hundred Seventy-Eight Only"
 */
export function amountInWords(paiseAmount: number): string {
  if (paiseAmount < 0) return `Minus ${amountInWords(-paiseAmount)}`;
  const rupees = Math.floor(paiseAmount / 100);
  const paise = paiseAmount % 100;
  const rupeePart = rupees > 0 ? `Rupees ${numberToWords(rupees)}` : '';
  const paisePart = paise > 0 ? `and ${numberToWords(paise)} Paise` : '';
  const parts = [rupeePart, paisePart].filter(Boolean);
  if (parts.length === 0) return 'Zero Rupees Only';
  return `${parts.join(' ')} Only`;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function numberToWords(n: number): string {
  if (n === 0) return 'Zero';
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? `-${ONES[n % 10]}` : ''}`;
  if (n < 1000) {
    const rem = n % 100;
    return `${ONES[Math.floor(n / 100)]} Hundred${rem ? ` ${numberToWords(rem)}` : ''}`;
  }
  if (n < 100000) {
    const rem = n % 1000;
    return `${numberToWords(Math.floor(n / 1000))} Thousand${rem ? ` ${numberToWords(rem)}` : ''}`;
  }
  if (n < 10000000) {
    const rem = n % 100000;
    return `${numberToWords(Math.floor(n / 100000))} Lakh${rem ? ` ${numberToWords(rem)}` : ''}`;
  }
  const rem = n % 10000000;
  return `${numberToWords(Math.floor(n / 10000000))} Crore${rem ? ` ${numberToWords(rem)}` : ''}`;
}

/**
 * Generate a friendly agreement reference from a year and sequence number.
 * e.g. AGR-2026-000123
 */
export function friendlyAgreementRef(year: number, seq: number): string {
  return `AGR-${year}-${String(seq).padStart(6, '0')}`;
}

/**
 * Generate a friendly booking reference.
 * e.g. BKG-2026-000042
 */
export function friendlyBookingRef(year: number, seq: number): string {
  return `BKG-${year}-${String(seq).padStart(6, '0')}`;
}

/**
 * Derive a stable friendly sequence number from a uuid-style id.
 * Uses the last 6 hex digits of the id as a decimal number 1–999999.
 */
export function seqFromId(id: string): number {
  const clean = id.replace(/[^0-9a-f]/gi, '');
  const tail = clean.slice(-6);
  return (parseInt(tail, 16) % 999999) + 1;
}

/**
 * Read a quote snapshot field, returning a rupee-formatted string.
 * Input values may be rupees (numbers) from the snapshot.
 */
export function readQuoteRupees(snapshot: Record<string, unknown>, key: string): string {
  const breakdown = snapshot.breakdown as Record<string, unknown> | undefined;
  const val = breakdown?.[key] ?? snapshot[key];
  if (typeof val === 'number') return formatRupees(val);
  if (typeof val === 'string' && val.trim()) return val;
  return '—';
}

/**
 * PDF-safe version of readQuoteRupees. Uses "Rs." prefix for WinAnsi compatibility.
 * Use this inside PDF generators (pdf-lib standard fonts cannot render ₹).
 */
export function readQuoteRupeesPdf(snapshot: Record<string, unknown>, key: string): string {
  const breakdown = snapshot.breakdown as Record<string, unknown> | undefined;
  const val = breakdown?.[key] ?? snapshot[key];
  if (typeof val === 'number') return formatRupeesPdf(val);
  if (typeof val === 'string' && val.trim()) return val;
  return '-';  // ASCII hyphen instead of em-dash for WinAnsi safety
}
