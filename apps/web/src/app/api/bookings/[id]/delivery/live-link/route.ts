import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import { getBookingById, recordLiveLinkVerificationResult } from '@adzunova/payments-db';
import { verifyCreatorLiveLink } from '@/lib/bookings/live-link-verifier';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Unauthorized: Creator session required' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const booking = await getBookingById(id);
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }
    if (booking.creatorId !== session.user.id) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (booking.status !== 'LIVE_LINK_PENDING') {
      throw new AppProblemError({
        status: 409,
        code: 'ILLEGAL_BOOKING_TRANSITION',
        title: 'Live Link Not Expected',
        detail: `Live link can only be submitted in LIVE_LINK_PENDING (current status: ${booking.status}).`,
      });
    }

    const body = (await req.json()) as { url?: unknown };
    const submittedUrl = String(body.url ?? '').trim();
    if (!submittedUrl) {
      throw new AppProblemError({
        status: 400,
        code: 'LIVE_LINK_REQUIRED',
        title: 'Live Link Required',
        detail: 'Provide the published post URL.',
      });
    }

    let verified;
    try {
      verified = await verifyCreatorLiveLink({
        creatorId: session.user.id,
        submittedUrl,
      });
    } catch (err) {
      throw new AppProblemError({
        status: 400,
        code: 'INVALID_LIVE_LINK',
        title: 'Invalid Live Link URL',
        detail: err instanceof Error ? err.message : 'Invalid live link URL.',
      });
    }

    const saved = await recordLiveLinkVerificationResult({
      bookingId: id,
      creatorId: session.user.id,
      platform: verified.platform,
      submittedUrl: verified.submittedUrl,
      extractedMediaId: verified.extractedMediaId,
      status: verified.status,
      verificationSource: verified.verificationSource,
      evidence: verified.evidence,
    });

    return NextResponse.json(saved, { status: 201 });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
