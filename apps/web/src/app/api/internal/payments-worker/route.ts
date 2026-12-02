import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  checkPaymentsHealth,
  runDuePaymentTimers,
  runPaymentReconciliation,
} from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';
import { RazorpayGatewayAdapter } from '@/lib/payments/razorpay-adapter';
import { PaymentsWorker } from '@/lib/payments/worker';

function timingSafeMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Authenticated internal endpoint invoked by Render Cron Job to run
 * PaymentsWorker outbox/queue jobs, due payment timers, and reconciliation.
 * Fails closed when INTERNAL_CRON_SECRET is unset or does not match.
 */
export async function POST(req: NextRequest) {
  const expectedSecret = (process.env.INTERNAL_CRON_SECRET || '').trim();
  if (!expectedSecret) {
    return NextResponse.json(
      { error: 'Internal cron endpoint not configured' },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get('authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token || !timingSafeMatch(token, expectedSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as { maxTicks?: number; dryRun?: boolean };
  if (body?.dryRun === true) {
    const health = await checkPaymentsHealth();
    return NextResponse.json({
      ok: health.configured && health.reachable,
      dryRun: true,
      health,
    });
  }

  const maxTicks = Number.isInteger(body?.maxTicks) ? Math.min(Math.max(body.maxTicks!, 1), 25) : 10;

  const worker = new PaymentsWorker(`cron-${crypto.randomUUID().slice(0, 8)}`);
  let outboxProcessed = 0;
  let queueJobsProcessed = 0;

  for (let i = 0; i < maxTicks; i += 1) {
    const tick = await worker.runOnce();
    outboxProcessed += tick.outboxProcessed;
    queueJobsProcessed += tick.queueJobsProcessed;
    if (tick.outboxProcessed === 0 && tick.queueJobsProcessed === 0) {
      break;
    }
  }

  const env = loadPaymentsEnv();
  const gateway = env.razorpayConfigured ? new RazorpayGatewayAdapter() : undefined;
  const timers = await runDuePaymentTimers({
    workerId: worker.workerId,
    releaseAdapter: gateway,
  });
  const reconciliation = await runPaymentReconciliation();

  return NextResponse.json({
    ok: true,
    workerId: worker.workerId,
    outboxProcessed,
    queueJobsProcessed,
    timers,
    reconciliation,
  });
}
