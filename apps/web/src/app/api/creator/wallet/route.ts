import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import { getCreatorWalletSummary } from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';

export async function GET() {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Unauthorized: Creator session required' }, { status: 401 });
  }

  try {
    const env = loadPaymentsEnv();
    const summary = await getCreatorWalletSummary(session.user.id);
    return NextResponse.json({
      ...summary,
      kycConfigured: env.kycConfigured,
      bankVerificationConfigured: env.payoutConfigured && env.razorpayMode !== 'off',
      payoutConfigured: env.payoutConfigured && env.featurePayments && env.razorpayMode !== 'off',
      bankCoolingOffHours: env.bankCoolingOffHours,
      firstPayoutHoldHours: env.firstPayoutHoldHours,
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
