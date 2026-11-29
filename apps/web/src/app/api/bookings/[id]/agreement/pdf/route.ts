import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails, AppProblemError } from '@adzunova/problem-details';
import {
  appendPaymentAuditEvent,
  getActiveAgreementForBooking,
  getAgreementByBookingAndVersion,
  getBookingById,
} from '@adzunova/payments-db';
import { getStorageAdapterForRole, resolveStorageRuntime } from '@/lib/storage/runtime';

/** Strip any non-ASCII (e.g. U+2026 ellipsis from SHA-256 display) so headers never throw ByteString errors */
function safeAscii(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[^\x00-\x7F]/g, '').slice(0, 16);
}

/**
 * GET /api/bookings/[id]/agreement/pdf
 *
 * Streams the agreement PDF (or byte-range slice) through our own authorized server route
 * using the scoped `reader` storage role. Never returns a raw R2 presigned URL to the browser.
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
    const isDownload = req.nextUrl.searchParams.get('download') === '1';
    const versionParam = req.nextUrl.searchParams.get('version');

    // Authorization: verify the caller is a party to this booking
    const booking = await getBookingById(id);
    if (!booking) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }
    if (
      (session.user.role === 'BRAND' && booking.brandId !== session.user.id) ||
      (session.user.role === 'CREATOR' && booking.creatorId !== session.user.id)
    ) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    let agr = null;
    if (versionParam) {
      const parsedVer = Number.parseInt(versionParam, 10);
      if (!Number.isSafeInteger(parsedVer) || parsedVer < 1) {
        return NextResponse.json({ error: 'Invalid version' }, { status: 400 });
      }
      agr = await getAgreementByBookingAndVersion(id, parsedVer);
    } else {
      agr = await getActiveAgreementForBooking(id);
    }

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

    // Guard: detect stale dev-bucket PDF on production runtime without rewriting object path
    const runtime = resolveStorageRuntime();
    if (bucket && bucket.includes('dev') && !runtime.isDevTarget) {
      throw new AppProblemError({
        status: 404,
        code: 'AGREEMENT_PDF_ENV_MISMATCH',
        title: 'Agreement PDF Unavailable',
        detail: 'Agreement PDF was generated in a development environment and is not available on production. Please regenerate.',
      });
    }

    // Stream from R2 using scoped `reader` role strictly
    const adapter = getStorageAdapterForRole('reader');
    if (!adapter.ok) {
      throw new AppProblemError({
        status: 503,
        code: 'STORAGE_NOT_CONFIGURED',
        title: 'Storage Not Configured',
        detail: adapter.reason,
      });
    }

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

    // Best-effort access audit (no URLs or secrets logged)
    void appendPaymentAuditEvent({
      actorId: session.user.id,
      actorRole: session.user.role,
      action: isDownload ? 'AGREEMENT_PDF_DOWNLOADED' : 'AGREEMENT_PDF_VIEWED',
      resourceType: 'AGREEMENT',
      resourceId: agr.agreementId,
      payload: {
        bookingId: id,
        version,
        signed: useSigned,
        sha256Prefix: safeAscii(sha256).slice(0, 12),
      },
    }).catch(() => {});

    const safeSha = safeAscii(sha256);
    const filename = `Adzunova-Agreement-${safeSha.slice(0, 8)}-v${version}.pdf`;
    const disposition = isDownload
      ? `attachment; filename="${filename}"`
      : `inline; filename="${filename}"`;

    const baseHeaders: Record<string, string> = {
      'Content-Type': 'application/pdf',
      'Content-Disposition': disposition,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'X-Robots-Tag': 'noindex',
      'X-Agreement-Sha256': safeSha,
    };

    // Byte-range support (RFC 9110)
    const rangeHeader = req.headers.get('range');
    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
      if (!m) {
        return new NextResponse(null, {
          status: 416,
          headers: { ...baseHeaders, 'Content-Range': `bytes */${pdfBytes.length}` },
        });
      }
      const total = pdfBytes.length;
      const start = m[1] ? Number.parseInt(m[1], 10) : 0;
      const end = m[2] ? Math.min(Number.parseInt(m[2], 10), total - 1) : total - 1;
      if (Number.isNaN(start) || Number.isNaN(end) || start > end || start >= total) {
        return new NextResponse(null, {
          status: 416,
          headers: { ...baseHeaders, 'Content-Range': `bytes */${total}` },
        });
      }
      const slice = pdfBytes.subarray(start, end + 1);
      return new NextResponse(slice as unknown as BodyInit, {
        status: 206,
        headers: {
          ...baseHeaders,
          'Content-Range': `bytes ${start}-${end}/${total}`,
          'Content-Length': String(slice.length),
        },
      });
    }

    return new NextResponse(pdfBytes as unknown as BodyInit, {
      status: 200,
      headers: {
        ...baseHeaders,
        'Content-Length': String(pdfBytes.length),
      },
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
