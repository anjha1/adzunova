import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import {
  enrichBookingsWithWorkspaceContext,
  isPaymentFeatureEnabled,
  listBookingsForUser,
} from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json(
      { error: 'Unauthorized: Creator session required' },
      { status: 401 }
    );
  }

  try {
    const url = new URL(req.url);
    const cursor = url.searchParams.get('cursor');
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const [result, dbFeaturePayments] = await Promise.all([
      listBookingsForUser({
        userId: session.user.id,
        role: 'CREATOR',
        cursor,
        limit,
      }),
      isPaymentFeatureEnabled('FEATURE_PAYMENTS'),
    ]);
    const env = loadPaymentsEnv();
    const checkoutInfraReady =
      env.featurePayments &&
      dbFeaturePayments &&
      env.razorpayMode !== 'off' &&
      env.razorpayConfigured &&
      env.razorpayWebhookConfigured &&
      env.publicKeyMatchesServerKey;
    const enrichedItems = await enrichBookingsWithWorkspaceContext(result.items, {
      checkoutInfraReady,
    });
    return NextResponse.json({ ...result, items: enrichedItems });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
