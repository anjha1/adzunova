import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import { resolveBookingDispute } from '@adzunova/payments-db';
import { RazorpayGatewayAdapter } from '@/lib/payments/razorpay-adapter';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Unauthorized: Admin session required' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const body = (await req.json()) as Record<string, unknown>;
    const resolution = String(body.resolution ?? '').toUpperCase() as
      | 'RELEASE'
      | 'REFUND'
      | 'PARTIAL_REFUND'
      | 'DISMISS';
    if (!['RELEASE', 'REFUND', 'PARTIAL_REFUND', 'DISMISS'].includes(resolution)) {
      throw new AppProblemError({
        status: 400,
        code: 'INVALID_DISPUTE_RESOLUTION',
        title: 'Invalid Resolution',
        detail: 'resolution must be RELEASE, REFUND, PARTIAL_REFUND, or DISMISS.',
      });
    }

    const checkerAdminId = String(
      body.checkerAdminId ?? req.headers.get('x-checker-admin-id') ?? ''
    ).trim();
    const notes = String(body.notes ?? '').trim() || `Resolved as ${resolution}`;
    const refundAmountPaise =
      body.refundAmountPaise !== undefined && body.refundAmountPaise !== null
        ? BigInt(String(body.refundAmountPaise))
        : undefined;

    const gateway = new RazorpayGatewayAdapter();
    const result = await resolveBookingDispute({
      disputeId: id,
      makerAdminId: session.user.id,
      checkerAdminId,
      resolution,
      refundAmountPaise,
      notes,
      gateway,
      releaseAdapter: gateway,
    });

    return NextResponse.json(result);
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
