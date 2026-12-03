import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import {
  getBookingPaymentSummary,
  isPaymentFeatureEnabled,
  processVerifiedPaymentWebhook,
} from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';
import { RazorpayGatewayAdapter } from '@/lib/payments/razorpay-adapter';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const env = loadPaymentsEnv();
    let [summary, featureEnabled] = await Promise.all([
      getBookingPaymentSummary({
        bookingId: id,
        actorId: session.user.id,
        actorRole: session.user.role,
      }),
      isPaymentFeatureEnabled('FEATURE_PAYMENTS'),
    ]);

    // Authenticated provider reconciliation fallback when webhook is delayed or missing
    if (
      summary.latestAttempt?.status === 'VERIFICATION_PENDING' &&
      summary.latestAttempt.providerPaymentId &&
      summary.latestAttempt.providerOrderId &&
      env.razorpayMode === 'test' &&
      env.razorpayConfigured
    ) {
      try {
        const gateway = new RazorpayGatewayAdapter();
        const rzpPayment = await gateway.fetchPayment(summary.latestAttempt.providerPaymentId);
        if (
          (rzpPayment.captured || rzpPayment.status === 'captured') &&
          rzpPayment.orderId === summary.latestAttempt.providerOrderId &&
          rzpPayment.amount === Number(summary.latestAttempt.amountPaise) &&
          rzpPayment.currency === summary.latestAttempt.currency
        ) {
          const reconPayload = JSON.stringify({
            source: 'authenticated_fetchPayment_reconciliation',
            paymentId: rzpPayment.id,
            orderId: rzpPayment.orderId,
            amount: rzpPayment.amount,
            currency: rzpPayment.currency,
          });
          await processVerifiedPaymentWebhook({
            eventId: `recon_pay_${rzpPayment.id}`,
            eventType: 'payment.captured',
            orderId: rzpPayment.orderId,
            paymentId: rzpPayment.id,
            amountPaise: BigInt(rzpPayment.amount),
            currency: rzpPayment.currency,
            providerStatus: rzpPayment.status || 'captured',
            payloadHash: crypto.createHash('sha256').update(reconPayload).digest('hex'),
          });
          summary = await getBookingPaymentSummary({
            bookingId: id,
            actorId: session.user.id,
            actorRole: session.user.role,
          });
        }
      } catch {
        // Keep VERIFICATION_PENDING if provider check is temporarily unreachable
      }
    }
    const effectiveFeaturePayments = env.featurePayments && featureEnabled;
    let paymentBlockerReason: string | null = null;
    if (!effectiveFeaturePayments) {
      paymentBlockerReason = 'Payments are currently disabled (FEATURE_PAYMENTS=false).';
    } else if (env.razorpayMode === 'off') {
      paymentBlockerReason = 'Razorpay checkout is disabled (RAZORPAY_MODE=off).';
    } else if (!env.razorpayConfigured) {
      paymentBlockerReason = 'Razorpay credentials are not configured on the server.';
    } else if (!env.razorpayWebhookConfigured) {
      paymentBlockerReason = 'Razorpay webhook secret is not configured on the server — checkout disabled.';
    } else if (!env.publicKeyMatchesServerKey) {
      paymentBlockerReason = 'NEXT_PUBLIC_RAZORPAY_KEY_ID does not match the server Razorpay key ID.';
    } else if (!summary.agreementReadiness.eligible) {
      paymentBlockerReason =
        summary.agreementReadiness.reason ||
        'Both brand and creator must have verified signatures on the active agreement before payment.';
    }

    const checkoutEligible =
      !paymentBlockerReason &&
      (summary.bookingStatus === 'SIGNED' || summary.bookingStatus === 'PAYMENT_PENDING');

    return NextResponse.json({
      ...summary,
      featurePaymentsEnabled: effectiveFeaturePayments,
      razorpayMode: env.razorpayMode,
      razorpayConfigured: env.razorpayConfigured,
      razorpayWebhookConfigured: env.razorpayWebhookConfigured,
      checkoutEligible,
      paymentBlockerReason,
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
