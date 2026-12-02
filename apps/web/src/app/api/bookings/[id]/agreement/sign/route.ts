import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import {
  initiateAgreementSigning,
  retryFinalSignedAgreementPdf,
  submitFirstPartyAgreementSignature,
} from '@/lib/bookings/agreement-service';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await req.json().catch(() => null)) as {
      action?: string;
      agreementId?: string;
      version?: number;
      pdfSha256?: string;
      agreed?: boolean;
      consentVersion?: string;
      fullLegalName?: string;
      place?: string;
    } | null;

    if (body?.action === 'retry_pdf') {
      const result = await retryFinalSignedAgreementPdf({
        bookingId: id,
        actorId: session.user.id,
        actorRole: session.user.role,
      });
      return NextResponse.json(result);
    }

    if (body && typeof body.agreed === 'boolean') {
      const result = await submitFirstPartyAgreementSignature({
        bookingId: id,
        actorId: session.user.id,
        actorRole: session.user.role,
        agreementId: String(body.agreementId || ''),
        version: Number(body.version),
        pdfSha256: String(body.pdfSha256 || ''),
        agreed: body.agreed,
        consentVersion: String(body.consentVersion || ''),
        fullLegalName: String(body.fullLegalName || ''),
        place: String(body.place || ''),
      });
      return NextResponse.json(result);
    }

    const result = await initiateAgreementSigning({
      bookingId: id,
      actorId: session.user.id,
      actorRole: session.user.role,
    });
    return NextResponse.json(result);
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
