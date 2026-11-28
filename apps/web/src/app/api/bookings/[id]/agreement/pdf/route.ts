import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import { getActiveAgreementForBooking, getBookingById } from '@adzunova/payments-db';
import { getStorageAdapterForRole, resolveStorageRuntime } from '@/lib/storage/runtime';
import { AppProblemError } from '@adzunova/problem-details';

/** Strip any non-ASCII (e.g. U+2026 ellipsis from SHA-256 display) so headers never throw ByteString errors */
function safeAscii(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[^\x00-\x7F]/g, '').slice(0, 16);
}

/**
 * GET /api/bookings/[id]/agreement/pdf
 *
 * Streams the agreement PDF through our own authorized server route.
 * Never returns a raw R2 presigned URL to the browser.
 *
 * Security headers:
 *   Content-Type: application/pdf
 *   Content-Disposition: inline; filename="Adzunova-Agreement-AGR-…-v1.pdf"
 *   Cache-Control: private, no-store
 *   X-Content-Type-Options: nosniff
 *   Referrer-Policy: no-referrer
 *   X-Robots-Tag: noindex
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const signed = req.nextUrl.searchParams.get('signed') === '1';

    // Authorization: verify the caller is a party to this booking
    const booking = await getBookingById(id);
    if (!booking) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (
      (session.user.role === 'BRAND' && booking.brandId !== session.user.id) ||
      (session.user.role === 'CREATOR' && booking.creatorId !== session.user.id)
    ) {
      // Return 404-style to avoid leaking booking existence to unauthorized callers
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const agr = await getActiveAgreementForBooking(id);
    if (!agr || !agr.pdfObjectKey || !agr.pdfBucket || !agr.pdfSha256) {
      throw new AppProblemError({
        status: 404,
        code: 'AGREEMENT_PDF_NOT_READY',
        title: 'Agreement PDF Not Ready',
        detail: 'Agreement PDF has not been generated yet.',
      });
    }

    const useSigned = Boolean(signed && agr.signedPdfObjectKey && agr.signedPdfBucket);
    const bucket = useSigned ? agr.signedPdfBucket! : agr.pdfBucket;
    const objectKey = useSigned ? agr.signedPdfObjectKey! : agr.pdfObjectKey;
    const sha256 = useSigned ? agr.signedPdfSha256! : agr.pdfSha256;
    const version = agr.version;

    // Guard: detect stale dev-bucket PDF on production runtime.
    // If the PDF was generated locally into adzunova-dev-* it won't exist on production.
    const runtime = resolveStorageRuntime();
    if (bucket && bucket.includes('dev') && !runtime.isDevTarget) {
      throw new AppProblemError({
        status: 404,
        code: 'AGREEMENT_PDF_ENV_MISMATCH',
        title: 'Agreement PDF Unavailable',
        detail: 'Agreement PDF was generated in a development environment and is not available on production. Please regenerate.',
      });
    }

    // Stream from R2 using server-side credentials — no presigned URL exposed.
    // Try 'reader' role first; fall back to 'processor' if reader keys are not configured.
    const adapter = (() => {
      const r = getStorageAdapterForRole('reader');
      if (r.ok) return r;
      return getStorageAdapterForRole('processor');
    })();
    if (!adapter.ok) {
      throw new AppProblemError({
        status: 503,
        code: 'STORAGE_NOT_CONFIGURED',
        title: 'Storage Not Configured',
        detail: adapter.reason,
      });
    }

    // Fetch via short presigned URL server-side — URL never reaches the browser
    const pdfBytes = await (async () => {
      const port = adapter.port as typeof adapter.port & { getObject?: (bucket: string, key: string) => Promise<Buffer> };
      if (typeof port.getObject === 'function') {
        return port.getObject(bucket, objectKey);
      }
      const presignedUrl = await adapter.port.presignGet(bucket, objectKey, 60);
      const r = await fetch(presignedUrl, { cache: 'no-store' });
      if (!r.ok) {
        throw new AppProblemError({
          status: 502,
          code: 'AGREEMENT_FETCH_FAILED',
          title: 'Agreement PDF Fetch Failed',
          detail: `Storage returned ${r.status}`,
        });
      }
      return Buffer.from(await r.arrayBuffer());
    })();

    // safeAscii strips U+2026 (…) or any non-ASCII char that would throw ByteString error
    const safeSha = safeAscii(sha256);
    const filename = `Adzunova-Agreement-${safeSha.slice(0, 8)}-v${version}.pdf`;
    const disposition = req.nextUrl.searchParams.get('download') === '1'
      ? `attachment; filename="${filename}"`
      : `inline; filename="${filename}"`;

    return new NextResponse(pdfBytes as unknown as BodyInit, {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': disposition,
        'Content-Length': String(pdfBytes.length),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
        'X-Robots-Tag': 'noindex',
        'X-Agreement-Sha256': safeSha,
      },
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}

