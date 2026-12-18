import crypto from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

export interface ReceiptPdfInput {
  receiptNumber: string;
  bookingId: string;
  brandName: string;
  creatorName: string;
  itemTitle: string;
  amountPaise: bigint;
  gstPaise?: bigint;
  currency: string;
  providerOrderId: string;
  providerPaymentId: string;
  holdOrSettlementStatus: string;
  capturedAtIso: string;
  isTestMode: boolean;
}

function formatInr(paise: bigint): string {
  const rupees = paise / BigInt(100);
  const rem = paise % BigInt(100);
  const formatted = rupees.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return rem === BigInt(0) ? `INR ${formatted}.00` : `INR ${formatted}.${rem.toString().padStart(2, '0')}`;
}

export async function generatePaymentReceiptPdf(input: ReceiptPdfInput): Promise<{
  pdfBuffer: Buffer;
  sha256: string;
}> {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595.28, 841.89]);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);

  let y = 785;
  const drawLine = (text: string, size = 11, bold = false, color = rgb(0.12, 0.14, 0.18)) => {
    page.drawText(text, {
      x: 52,
      y,
      size,
      font: bold ? fontBold : fontRegular,
      color,
    });
    y -= size + 10;
  };

  drawLine('ADZUNOVA PAYMENT RECEIPT', 18, true, rgb(0.06, 0.09, 0.16));
  if (input.isTestMode) {
    drawLine('TEST MODE DOCUMENT — NOT A TAX INVOICE / NO REAL MONEY MOVED', 10, true, rgb(0.75, 0.25, 0.1));
  } else {
    drawLine('PAYMENT RECEIPT — NOT A GST TAX INVOICE', 10, true, rgb(0.35, 0.4, 0.48));
  }

  y -= 10;
  drawLine(`Receipt Number: ${input.receiptNumber}`, 12, true);
  drawLine(`Issued At (UTC): ${input.capturedAtIso}`, 10);
  drawLine(`Booking ID: ${input.bookingId}`, 10);
  drawLine(`Deliverable: ${input.itemTitle}`, 10);

  y -= 8;
  drawLine(`Payer (Brand): ${input.brandName}`, 11, true);
  drawLine(`Creator: ${input.creatorName}`, 11);

  y -= 8;
  drawLine(`Amount Captured: ${formatInr(input.amountPaise)} (${input.currency})`, 13, true, rgb(0.05, 0.45, 0.25));
  if (input.gstPaise !== undefined && input.gstPaise > BigInt(0)) {
    drawLine(`GST Included (Historical Snapshot): ${formatInr(input.gstPaise)}`, 10);
  } else {
    drawLine('GST Collected: INR 0.00 (Launch no-GST collection treatment)', 10);
  }
  drawLine(`Razorpay Order ID: ${input.providerOrderId}`, 10);
  drawLine(`Razorpay Payment ID: ${input.providerPaymentId}`, 10);
  drawLine(`Funds Protection Status: ${input.holdOrSettlementStatus}`, 10);

  y -= 16;
  drawLine(
    'Note: Tax invoice issuance is separate and currently pending CA-approved GST/SAC numbering.',
    9,
    false,
    rgb(0.4, 0.45, 0.52)
  );

  const bytes = await pdfDoc.save();
  const pdfBuffer = Buffer.from(bytes);
  const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');
  return { pdfBuffer, sha256 };
}
