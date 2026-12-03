import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import {
  attachProviderOrderToAttempt,
  beginOrReusePaymentAttempt,
  cancelOrFailPaymentAttempt,
  claimOrderCreationLock,
  getPaymentAttemptById,
  isPaymentFeatureEnabled,
} from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';
import { RazorpayGatewayAdapter } from '@/lib/payments/razorpay-adapter';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || session.user.role !== 'BRAND') {
    return NextResponse.json({ error: 'Unauthorized: Brand session required' }, { status: 401 });
  }

  try {
    const enabled = await isPaymentFeatureEnabled('FEATURE_PAYMENTS');
    if (!enabled) {
      throw new AppProblemError({
        status: 503,
        code: 'FEATURE_PAYMENTS_DISABLED',
        title: 'Payments Disabled',
        detail: 'Payment checkout is not enabled yet (FEATURE_PAYMENTS=false).',
      });
    }

    const env = loadPaymentsEnv();
    if (!env.razorpayWebhookConfigured) {
      throw new AppProblemError({
        status: 503,
        code: 'RAZORPAY_WEBHOOK_NOT_CONFIGURED',
        title: 'Webhook Secret Not Configured',
        detail: 'RAZORPAY_WEBHOOK_SECRET is required before starting Razorpay checkout.',
      });
    }
    if (!env.publicKeyMatchesServerKey) {
      throw new AppProblemError({
        status: 500,
        code: 'RAZORPAY_PUBLIC_KEY_MISMATCH',
        title: 'Razorpay Key Configuration Mismatch',
        detail: 'NEXT_PUBLIC_RAZORPAY_KEY_ID does not match the server Razorpay key ID.',
      });
    }

    const { id } = await context.params;
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const idempotencyKey =
      req.headers.get('idempotency-key') ||
      (typeof body.idempotencyKey === 'string' ? body.idempotencyKey : undefined);

    const gateway = new RazorpayGatewayAdapter();

    // Server computes amountPaise & currency strictly from immutable accepted quote; client inputs ignored
    let { attempt, reused } = await beginOrReusePaymentAttempt({
      bookingId: id,
      brandId: session.user.id,
      idempotencyKey,
    });

    if (attempt.providerOrderId) {
      let existingValid = false;
      try {
        const existingOrder = await gateway.fetchOrder(attempt.providerOrderId);
        if (existingOrder.status === 'paid') {
          throw new AppProblemError({
            status: 409,
            code: 'ORDER_ALREADY_PAID',
            title: 'Payment Already Authorized',
            detail: 'This payment order is already paid and awaiting webhook confirmation.',
          });
        }
        if (
          existingOrder.amount === Number(attempt.amountPaise) &&
          existingOrder.currency === attempt.currency
        ) {
          existingValid = true;
        }
      } catch (err) {
        if (err instanceof AppProblemError && err.code === 'ORDER_ALREADY_PAID') {
          throw err;
        }
        existingValid = false;
      }

      if (!existingValid) {
        await cancelOrFailPaymentAttempt({
          bookingId: id,
          brandId: session.user.id,
          attemptId: attempt.attemptId,
          status: 'FAILED',
          reason: 'Existing Razorpay order failed verification or mismatched quote/account; creating fresh order',
        });
        const fresh = await beginOrReusePaymentAttempt({
          bookingId: id,
          brandId: session.user.id,
          idempotencyKey: idempotencyKey ? `${idempotencyKey}:retry` : undefined,
        });
        attempt = fresh.attempt;
        reused = fresh.reused;
      }
    }

    let finalAttempt = attempt;

    if (!finalAttempt.providerOrderId) {
      const leaseOwner = `chk_${crypto.randomUUID()}`;
      const locked = await claimOrderCreationLock({
        attemptId: finalAttempt.attemptId,
        leaseOwner,
      });

      if (!locked) {
        for (let i = 0; i < 4; i += 1) {
          await new Promise((r) => setTimeout(r, 250));
          const refreshed = await getPaymentAttemptById(finalAttempt.attemptId);
          if (refreshed?.providerOrderId) {
            finalAttempt = refreshed;
            reused = true;
            break;
          }
        }
        if (!finalAttempt.providerOrderId) {
          throw new AppProblemError({
            status: 409,
            code: 'CHECKOUT_IN_PROGRESS',
            title: 'Checkout In Progress',
            detail: 'A payment order is already being created for this booking. Please retry in a moment.',
          });
        }
      } else {
        const expectedAmount = Number(finalAttempt.amountPaise);
        const existingByReceipt = await gateway.fetchOrdersByReceipt(finalAttempt.attemptId);
        let order = existingByReceipt.find(
          (o) =>
            o.status !== 'paid' &&
            o.amount === expectedAmount &&
            o.currency === finalAttempt.currency
        );

        if (!order) {
          try {
            order = await gateway.createOrder({
              amountPaise: BigInt(finalAttempt.amountPaise),
              currency: finalAttempt.currency,
              receipt: finalAttempt.attemptId,
              notes: {
                bookingId: id,
                attemptId: finalAttempt.attemptId,
                agreementId: finalAttempt.agreementId,
              },
            });
          } catch (createErr) {
            // Reconcile ambiguous timeout: check if Razorpay actually created the order
            const recovered = await gateway.fetchOrdersByReceipt(finalAttempt.attemptId);
            order = recovered.find(
              (o) =>
                o.status !== 'paid' &&
                o.amount === expectedAmount &&
                o.currency === finalAttempt.currency
            );
            if (!order) {
              throw createErr;
            }
          }
        }

        finalAttempt = await attachProviderOrderToAttempt({
          attemptId: finalAttempt.attemptId,
          bookingId: id,
          providerOrderId: order.id,
          actorId: session.user.id,
        });
      }
    }

    return NextResponse.json(
      {
        attempt: finalAttempt,
        reused,
        publicKeyId: env.razorpayPublicKeyId,
        order: {
          id: finalAttempt.providerOrderId,
          amountPaise: finalAttempt.amountPaise,
          currency: finalAttempt.currency,
        },
      },
      { status: reused ? 200 : 201 }
    );
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
