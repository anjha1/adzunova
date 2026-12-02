import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { AppProblemError, toProblemDetails } from '@adzunova/problem-details';
import {
  processRefundWebhookEvent,
  processRouteWebhookEvent,
  processVerifiedPaymentWebhook,
  recordFailedPaymentWebhook,
} from '@adzunova/payments-db';
import { RazorpayGatewayAdapter } from '@/lib/payments/razorpay-adapter';

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature') || '';
    if (!signature) {
      throw new AppProblemError({
        status: 400,
        code: 'MISSING_WEBHOOK_SIGNATURE',
        title: 'Missing Webhook Signature',
        detail: 'x-razorpay-signature header is required.',
      });
    }

    const gateway = new RazorpayGatewayAdapter();
    const valid = gateway.verifyWebhookSignature({ rawBody, signature });
    if (!valid) {
      throw new AppProblemError({
        status: 401,
        code: 'INVALID_WEBHOOK_SIGNATURE',
        title: 'Invalid Webhook Signature',
        detail: 'Razorpay webhook signature verification failed.',
      });
    }

    const payload = JSON.parse(rawBody) as Record<string, unknown>;
    const eventType = String(payload.event || '');
    const payloadObj = payload.payload as Record<string, unknown> | undefined;
    const paymentEntity = (payloadObj?.payment as Record<string, unknown> | undefined)?.entity as
      | Record<string, unknown>
      | undefined;
    const orderEntity = (payloadObj?.order as Record<string, unknown> | undefined)?.entity as
      | Record<string, unknown>
      | undefined;

    if (eventType === 'payment.failed') {
      const paymentId = String(paymentEntity?.id || '');
      const orderId = String(paymentEntity?.order_id || orderEntity?.id || '');
      const reason = String(
        paymentEntity?.error_description ||
          paymentEntity?.error_reason ||
          'Razorpay reported payment failure'
      );
      const eventId =
        req.headers.get('x-razorpay-event-id') || `rzp_${eventType}_${orderId}_${paymentId}`;
      const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');

      const failedResult = await recordFailedPaymentWebhook({
        eventId,
        eventType,
        orderId,
        paymentId,
        reason,
        payloadHash,
      });
      return NextResponse.json({ ok: true, ...failedResult });
    }

    if (eventType === 'transfer.processed' || eventType === 'settlement.processed') {
      const transferEntity = (payloadObj?.transfer as Record<string, unknown> | undefined)?.entity as
        | Record<string, unknown>
        | undefined;
      const transferId = String(transferEntity?.id || '');
      const paymentId = transferEntity?.source ? String(transferEntity.source) : undefined;
      const amountPaise = BigInt(String(transferEntity?.amount ?? 0));
      const currency = String(transferEntity?.currency || 'INR');
      const providerStatus = String(transferEntity?.status || 'processed');
      const settlementStatus = transferEntity?.settlement_status
        ? String(transferEntity.settlement_status)
        : null;
      const onHold = Boolean(transferEntity?.on_hold);
      const eventId =
        req.headers.get('x-razorpay-event-id') || `rzp_${eventType}_${transferId}`;
      const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');

      const routeResult = await processRouteWebhookEvent({
        eventId,
        eventType,
        transferId,
        paymentId,
        amountPaise,
        currency,
        providerStatus,
        settlementStatus,
        onHold,
        payloadHash,
      });
      return NextResponse.json({ ok: true, ...routeResult });
    }

    if (eventType === 'refund.processed' || eventType === 'refund.failed') {
      const refundEntity = (payloadObj?.refund as Record<string, unknown> | undefined)?.entity as
        | Record<string, unknown>
        | undefined;
      const refundId = String(refundEntity?.id || '');
      const paymentId = String(refundEntity?.payment_id || paymentEntity?.id || '');
      const amountPaise = BigInt(String(refundEntity?.amount ?? 0));
      const currency = String(refundEntity?.currency || 'INR');
      const eventId =
        req.headers.get('x-razorpay-event-id') || `rzp_${eventType}_${refundId}`;
      const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');

      const refundResult = await processRefundWebhookEvent({
        eventId,
        eventType,
        refundId,
        paymentId,
        amountPaise,
        currency,
        payloadHash,
      });
      return NextResponse.json({ ok: true, ...refundResult });
    }

    if (eventType !== 'payment.captured' && eventType !== 'order.paid') {
      return NextResponse.json({ ok: true, outcome: 'IGNORED', eventType });
    }

    const paymentId = String(paymentEntity?.id || '');
    const orderId = String(paymentEntity?.order_id || orderEntity?.id || '');
    const amountPaise = BigInt(String(paymentEntity?.amount ?? orderEntity?.amount_paid ?? 0));
    const currency = String(paymentEntity?.currency || orderEntity?.currency || 'INR');
    const providerStatus = String(paymentEntity?.status || orderEntity?.status || '');
    const eventId =
      req.headers.get('x-razorpay-event-id') ||
      `rzp_${eventType}_${orderId}_${paymentId}`;
    const payloadHash = crypto.createHash('sha256').update(rawBody).digest('hex');

    const result = await processVerifiedPaymentWebhook({
      eventId,
      eventType,
      orderId,
      paymentId,
      amountPaise,
      currency,
      providerStatus,
      payloadHash,
    });

    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
