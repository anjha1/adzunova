import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import {
  recordAgreementCallbackOutcome,
  recordVerifiedAgreementSignature,
} from '@adzunova/payments-db';
import { getESignWebhookAdapter } from '@/lib/bookings/esign-port';
import { getStorageAdapterForRole } from '@/lib/storage/runtime';

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const headers: Record<string, string | undefined> = {};
    req.headers.forEach((value, key) => {
      headers[key.toLowerCase()] = value;
    });

    const adapter = getESignWebhookAdapter();
    const verified = await adapter.verifyCallback({ rawBody, headers });

    const eventType = verified.eventType ?? 'SIGNED';
    if (eventType === 'DECLINED' || eventType === 'CANCELLED' || eventType === 'EXPIRED') {
      const outcome = await recordAgreementCallbackOutcome({
        eventType,
        agreementId: verified.agreementId,
        bookingId: verified.bookingId,
        version: verified.version,
        pdfSha256: verified.pdfSha256,
        signerRole: verified.signerRole,
        signerId: verified.signerId,
        callbackId: verified.callbackId,
        provider: verified.provider,
        reason: verified.reason,
      });

      return NextResponse.json({
        ok: true,
        duplicate: outcome.duplicate,
        eventType,
        agreementStatus: outcome.agreement.status,
        bookingStatus: outcome.bookingStatus,
      });
    }

    let signedPdf: { bucket: string; objectKey: string; sha256: string } | null = null;
    let auditCertificate: { bucket: string; objectKey: string; sha256: string } | null = null;

    if (verified.signedPdfBytes || verified.auditCertificateBytes) {
      const processor = getStorageAdapterForRole('processor');
      const privateBucket = processor.ok ? processor.runtime.buckets.private : null;
      if (!processor.ok || !privateBucket) {
        throw new AppProblemError({
          status: 503,
          code: 'STORAGE_NOT_CONFIGURED',
          title: 'Storage Not Configured',
          detail: 'Cannot store signed agreement PDF: private storage processor role is not configured.',
        });
      }

      if (verified.signedPdfBytes) {
        const signedSha = crypto.createHash('sha256').update(verified.signedPdfBytes).digest('hex');
        const signedKey = `private/agreements/${verified.bookingId}/${verified.agreementId}/v${verified.version}/signed.pdf`;
        await processor.port.put(privateBucket, signedKey, verified.signedPdfBytes, {
          contentType: 'application/pdf',
          contentLength: verified.signedPdfBytes.length,
        });
        signedPdf = {
          bucket: privateBucket,
          objectKey: signedKey,
          sha256: signedSha,
        };
      }

      if (verified.auditCertificateBytes) {
        const certSha = crypto.createHash('sha256').update(verified.auditCertificateBytes).digest('hex');
        const certKey = `private/agreements/${verified.bookingId}/${verified.agreementId}/v${verified.version}/audit-certificate.pdf`;
        await processor.port.put(privateBucket, certKey, verified.auditCertificateBytes, {
          contentType: 'application/pdf',
          contentLength: verified.auditCertificateBytes.length,
        });
        auditCertificate = {
          bucket: privateBucket,
          objectKey: certKey,
          sha256: certSha,
        };
      }
    }

    const result = await recordVerifiedAgreementSignature({
      agreementId: verified.agreementId,
      bookingId: verified.bookingId,
      version: verified.version,
      pdfSha256: verified.pdfSha256,
      signerRole: verified.signerRole,
      signerId: verified.signerId,
      callbackId: verified.callbackId,
      provider: verified.provider,
      providerEnvelopeId: verified.providerEnvelopeId,
      evidence: verified.evidence,
      signedPdf,
      auditCertificate,
      requireSignedPdfOnCompletion: true,
    });

    return NextResponse.json({
      ok: true,
      duplicate: result.duplicate,
      agreementStatus: result.agreement.status,
      bookingStatus: result.bookingStatus,
      signedPdfSha256: result.agreement.signedPdfSha256,
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
