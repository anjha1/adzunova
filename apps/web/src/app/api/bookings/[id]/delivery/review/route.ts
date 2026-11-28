import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import { reviewDeliverableSubmission } from '@adzunova/payments-db';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'BRAND') {
    return NextResponse.json({ error: 'Unauthorized: Brand session required' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await req.json()) as {
      submissionId?: unknown;
      expectedVersion?: unknown;
      decision?: unknown;
      reason?: unknown;
      comment?: unknown;
    };

    const submissionId = String(body.submissionId ?? '').trim();
    const expectedVersion = Number(body.expectedVersion);
    const decision = String(body.decision ?? '').trim();

    if (
      !submissionId ||
      !Number.isInteger(expectedVersion) ||
      expectedVersion < 1 ||
      (decision !== 'APPROVED' && decision !== 'REVISION_REQUESTED')
    ) {
      throw new AppProblemError({
        status: 400,
        code: 'INVALID_REVIEW_PAYLOAD',
        title: 'Invalid Review Payload',
        detail: 'submissionId, expectedVersion (>=1), and decision (APPROVED | REVISION_REQUESTED) are required.',
      });
    }

    const result = await reviewDeliverableSubmission({
      bookingId: id,
      brandId: session.user.id,
      submissionId,
      expectedVersion,
      decision,
      reason: typeof body.reason === 'string' ? body.reason : undefined,
      comment: typeof body.comment === 'string' ? body.comment : undefined,
    });

    return NextResponse.json(result);
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
