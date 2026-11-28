import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { toProblemDetails } from '@adzunova/problem-details';
import { processPayoutWebhook } from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';
import { verifyRazorpayXWebhookSignature } from '@/lib/payments/kyc-payout-ports';

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-razorpay-signature');
    const env = loadPaymentsEnv();
    const creds = env.getRazorpayXCredentials();

    if (!verifyRazorpayXWebhookSignature(rawBody, signature, creds?.webhookSecret || process.env.RAZORPAYX_WEBHOOK_SECRET)) {
      return NextResponse.json({ error: 'Invalid webhook signature' }, { status: 401 });
    }

    const payload = JSON.parse(rawBody) as {
      event?: string;
      payload?: {
        payout?: {
          entity?: {
            id?: string;
            amount?: number;
            reference_id?: string;
            failure_reason?: string;
          };
        };
      };
    };

    const eventType = String(payload.event || '');
    if (
      eventType !== 'payout.processed' &&
      eventType !== 'payout.reversed' &&
      eventType !== 'payout.rejected' &&
      eventType !== 'payout.failed'
    ) {
      return NextResponse.json({ outcome: 'IGNORED_EVENT_TYPE' });
    }

    const entity = payload.payload?.payout?.entity;
    const eventId =
      req.headers.get('x-razorpay-event-id') ||
      `rzpx_${crypto.createHash('sha256').update(rawBody).digest('hex').slice(0, 24)}`;

    const result = await processPayoutWebhook({
      eventId,
      provider: 'RAZORPAYX',
      eventType,
      payoutId: entity?.id ?? null,
      withdrawalId: entity?.reference_id ?? null,
      amountPaise: typeof entity?.amount === 'number' ? BigInt(entity.amount) : null,
      failureReason: entity?.failure_reason,
      payloadHash: crypto.createHash('sha256').update(rawBody).digest('hex'),
    });

    return NextResponse.json(result);
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
