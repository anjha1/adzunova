import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import { getPaymentsMongoDb } from '@adzunova/payments-db';
import { getStorageAdapterForRole } from '@/lib/storage/runtime';
import { buildPrivateKey, computeTenantShard } from '@/lib/storage/keys';
import { loadPaymentsEnv } from '@/lib/payments/env';
import { generatePaymentReceiptPdf } from '@/lib/payments/receipt-pdf';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const db = await getPaymentsMongoDb();
    const booking = await db.collection('pay_bookings').findOne({ bookingId: id });
    if (!booking) {
      throw new AppProblemError({
        status: 404,
        code: 'BOOKING_NOT_FOUND',
        title: 'Booking Not Found',
        detail: `Booking ${id} does not exist.`,
      });
    }

    const isParticipant =
      (session.user.role === 'BRAND' && String(booking.brandId) === session.user.id) ||
      (session.user.role === 'CREATOR' && String(booking.creatorId) === session.user.id);
    if (!isParticipant) {
      throw new AppProblemError({
        status: 403,
        code: 'BOOKING_FORBIDDEN',
        title: 'Forbidden',
        detail: 'You are not authorized to download this receipt.',
      });
    }

    const attempt = await db
      .collection('pay_payment_attempts')
      .findOne({ bookingId: id, status: 'CAPTURED' }, { sort: { createdAt: -1 } });

    if (!attempt || !attempt.receiptNumber) {
      throw new AppProblemError({
        status: 409,
        code: 'RECEIPT_NOT_AVAILABLE',
        title: 'Receipt Unavailable',
        detail: 'Payment receipt is only available after payment capture is confirmed.',
      });
    }

    const receiptNumber = String(attempt.receiptNumber);
    const storage = getStorageAdapterForRole('processor');

    // Reuse already-stored PDF if present in private storage
    if (storage.ok && attempt.receiptPdfBucket && attempt.receiptPdfObjectKey) {
      try {
        const existingObj = await storage.port.get(
          String(attempt.receiptPdfBucket),
          String(attempt.receiptPdfObjectKey)
        );
        const chunks: Buffer[] = [];
        for await (const chunk of existingObj.body) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const pdfBytes = Buffer.concat(chunks);
        if (pdfBytes.length > 0) {
          return new NextResponse(new Uint8Array(pdfBytes), {
            status: 200,
            headers: {
              'Content-Type': 'application/pdf',
              'Content-Disposition': `attachment; filename="receipt-${receiptNumber}.pdf"`,
              'Cache-Control': 'private, no-store',
            },
          });
        }
      } catch {
        // Fall through to regenerate and persist on retry
      }
    }

    const env = loadPaymentsEnv();
    const qs = (booking.quoteSnapshot ?? {}) as Record<string, unknown>;
    const exact = (qs.exactPaise ?? {}) as Record<string, unknown>;
    const rawGstPaise =
      exact.gstPaise !== undefined && exact.gstPaise !== null
        ? BigInt(String(exact.gstPaise))
        : typeof qs.gstAmount === 'number'
        ? BigInt(Math.round(qs.gstAmount * 100))
        : BigInt(0);

    const { pdfBuffer, sha256 } = await generatePaymentReceiptPdf({
      receiptNumber,
      bookingId: id,
      brandName: String(booking.brandName || 'Brand'),
      creatorName: String(booking.creatorName || 'Creator'),
      itemTitle: String(booking.itemTitle || 'Collaboration'),
      amountPaise: BigInt(String(attempt.amountPaise)),
      gstPaise: rawGstPaise,
      currency: String(attempt.currency || 'INR'),
      providerOrderId: String(attempt.providerOrderId || ''),
      providerPaymentId: String(attempt.providerPaymentId || ''),
      holdOrSettlementStatus: String(attempt.holdOrSettlementStatus || 'NONE'),
      capturedAtIso: new Date((attempt.capturedAt || attempt.updatedAt || new Date()) as Date | string).toISOString(),
      isTestMode: attempt.providerMode ? attempt.providerMode !== 'live' : env.razorpayMode !== 'live',
    });

    if (storage.ok) {
      try {
        const privateBucket = storage.runtime.buckets.private;
        const objectKey = buildPrivateKey({
          domain: 'receipts',
          tenantShard: computeTenantShard(String(booking.brandId)),
          entityId: id,
          assetId: receiptNumber,
          version: 1,
          ext: 'pdf',
        });
        await storage.port.put(privateBucket, objectKey, pdfBuffer, {
          contentType: 'application/pdf',
          contentLength: pdfBuffer.length,
          cacheControl: 'private, no-store',
        });
        await db.collection('pay_payment_attempts').updateOne(
          { attemptId: attempt.attemptId },
          {
            $set: {
              receiptPdfBucket: privateBucket,
              receiptPdfObjectKey: objectKey,
              receiptPdfSha256: sha256,
              updatedAt: new Date(),
            },
          }
        );
      } catch {
        // Still return the generated PDF even if private R2 persistence transiently fails
      }
    }

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `attachment; filename="receipt-${receiptNumber}.pdf"`,
        'Cache-Control': 'private, no-store',
      },
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
