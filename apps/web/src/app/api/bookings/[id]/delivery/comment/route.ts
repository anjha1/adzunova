import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import { addDeliverableComment } from '@adzunova/payments-db';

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
    const body = (await req.json()) as {
      submissionId?: unknown;
      expectedVersion?: unknown;
      body?: unknown;
    };

    const submissionId = String(body.submissionId ?? '').trim();
    const expectedVersion = Number(body.expectedVersion);
    if (!submissionId || !Number.isInteger(expectedVersion) || expectedVersion < 1) {
      throw new AppProblemError({
        status: 400,
        code: 'INVALID_COMMENT_PAYLOAD',
        title: 'Invalid Comment Payload',
        detail: 'submissionId and expectedVersion are required.',
      });
    }

    const comment = await addDeliverableComment({
      bookingId: id,
      submissionId,
      expectedVersion,
      actorId: session.user.id,
      actorRole: session.user.role,
      body: String(body.body ?? ''),
    });

    return NextResponse.json({ comment }, { status: 201 });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
