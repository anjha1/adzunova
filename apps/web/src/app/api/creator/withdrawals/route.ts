import { NextRequest, NextResponse } from 'next/server';
import { getSession, identityRequest } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import {
  markWithdrawalSubmittedOrTimeout,
  requestCreatorWithdrawal,
} from '@adzunova/payments-db';
import { getPayoutPort } from '@/lib/payments/kyc-payout-ports';
import { loadPaymentsEnv } from '@/lib/payments/env';

const AUTH_COOKIE_NAME = process.env.AUTH_COOKIE_NAME || 'adzunova_session';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'CREATOR') {
    return NextResponse.json({ error: 'Unauthorized: Creator session required' }, { status: 401 });
  }

  try {
    const env = loadPaymentsEnv();
    const payoutPort = getPayoutPort();
    if (!payoutPort.configured) {
      throw new AppProblemError({
        status: 503,
        code: 'PAYOUT_NOT_CONFIGURED',
        title: 'Payout Provider Not Configured',
        detail: 'Payout execution is disabled until RazorpayX test/live credentials are configured and enabled.',
      });
    }

    const body = (await req.json()) as {
      amountPaise?: unknown;
      idempotencyKey?: unknown;
      otpCode?: unknown;
    };

    const amountStr = String(body.amountPaise ?? '').trim();
    if (!/^\d+$/.test(amountStr)) {
      throw new AppProblemError({
        status: 400,
        code: 'INVALID_WITHDRAWAL_AMOUNT',
        title: 'Invalid Amount',
        detail: 'amountPaise must be a positive integer string.',
      });
    }
    const amountPaise = BigInt(amountStr);
    const idempotencyKey = String(body.idempotencyKey ?? '').trim();
    if (!idempotencyKey) {
      throw new AppProblemError({
        status: 400,
        code: 'MISSING_IDEMPOTENCY_KEY',
        title: 'Idempotency Key Required',
        detail: 'idempotencyKey is required for withdrawal requests.',
      });
    }

    // Step-up authentication: verify fresh OTP via identity-service
    const otpCode = String(body.otpCode ?? '').trim();
    const sessionCookie = req.cookies.get(AUTH_COOKIE_NAME)?.value;
    if (!otpCode || !sessionCookie) {
      throw new AppProblemError({
        status: 403,
        code: 'STEP_UP_REQUIRED',
        title: 'Step-Up Verification Required',
        detail: 'Provide a valid 6-digit step-up OTP code to authorize withdrawal.',
      });
    }

    const otpVerify = await identityRequest('/api/v1/auth/otp/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionCookie}`,
      },
      body: JSON.stringify({ code: otpCode, purpose: 'TWO_FACTOR_AUTH' }),
    });
    if (otpVerify.error) {
      throw new AppProblemError({
        status: 403,
        code: 'STEP_UP_FAILED',
        title: 'Step-Up Verification Failed',
        detail: otpVerify.error,
      });
    }

    const requested = await requestCreatorWithdrawal({
      creatorId: session.user.id,
      amountPaise,
      idempotencyKey,
      stepUpVerifiedAt: new Date(),
      provider: env.payoutProvider === 'razorpayx' ? 'RAZORPAYX' : 'UNCONFIGURED',
    });

    if (requested.idempotentReplay) {
      return NextResponse.json(requested);
    }

    // Note: actual provider dispatch uses decrypted bank details inside a worker or explicit adapter call
    await markWithdrawalSubmittedOrTimeout({
      withdrawalId: requested.withdrawal.withdrawalId,
      outcome: 'PENDING',
      provider: payoutPort.providerName,
    });

    return NextResponse.json(requested, { status: 201 });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
