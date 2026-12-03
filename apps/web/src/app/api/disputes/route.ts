import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import { listDisputesForUser, openBookingDispute } from '@adzunova/payments-db';

export async function GET() {
  const session = await getSession();
  if (
    !session?.user ||
    (session.user.role !== 'BRAND' &&
      session.user.role !== 'CREATOR' &&
      session.user.role !== 'ADMIN')
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const disputes = await listDisputesForUser({
      userId: session.user.id,
      role: session.user.role,
    });
    return NextResponse.json({ disputes });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (
    !session?.user ||
    (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')
  ) {
    return NextResponse.json({ error: 'Unauthorized: Brand or Creator session required' }, { status: 401 });
  }

  try {
    const body = (await req.json()) as Record<string, unknown>;
    const bookingId = String(body.bookingId ?? '').trim();
    const reason = String(body.reason ?? '').trim();
    const description = String(body.description ?? '').trim();
    const evidenceAssetIds = Array.isArray(body.evidenceAssetIds)
      ? body.evidenceAssetIds.map((x) => String(x))
      : undefined;

    const dispute = await openBookingDispute({
      bookingId,
      actorId: session.user.id,
      actorRole: session.user.role,
      reason,
      description,
      evidenceAssetIds,
    });

    return NextResponse.json({ dispute }, { status: 201 });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
