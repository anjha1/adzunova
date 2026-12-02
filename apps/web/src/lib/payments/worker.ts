import crypto from 'node:crypto';
import {
  claimNextOutboxEvent,
  markOutboxPublished,
  markOutboxFailed,
  MongoQueueAdapter,
  checkPaymentsHealth,
  closePaymentsDb,
  processDeliverableReviewSlaJob,
  releaseRouteHoldForBooking,
  requestAndExecuteBookingRefund,
} from '@adzunova/payments-db';
import { RazorpayGatewayAdapter } from './razorpay-adapter';
import { scrubSecrets } from '@adzunova/problem-details';

export interface WorkerTickResult {
  outboxProcessed: number;
  queueJobsProcessed: number;
}

export class PaymentsWorker {
  readonly workerId: string;
  private readonly queue = new MongoQueueAdapter();
  private stopping = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(workerId = `pay-worker-${process.pid}-${crypto.randomUUID().slice(0, 8)}`) {
    this.workerId = workerId;
  }

  async runOnce(handlers?: {
    onOutboxEvent?: (eventType: string, payloadJson: string) => Promise<void>;
    onQueueJob?: (jobType: string, payloadJson: string) => Promise<void>;
  }): Promise<WorkerTickResult> {
    let outboxProcessed = 0;
    let queueJobsProcessed = 0;

    const event = await claimNextOutboxEvent(this.workerId);
    if (event) {
      try {
        if (handlers?.onOutboxEvent) {
          await handlers.onOutboxEvent(event.eventType, event.payloadJson);
        }
        await markOutboxPublished(event.eventId, this.workerId);
        outboxProcessed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Outbox handler failed';
        await markOutboxFailed(event, scrubSecrets(msg));
      }
    }

    const job = await this.queue.leaseNext('payments_default', this.workerId);
    if (job) {
      try {
        if (handlers?.onQueueJob) {
          await handlers.onQueueJob(job.jobType, job.payloadJson);
        } else if (job.jobType === 'DELIVERABLE_REVIEW_SLA') {
          const payload = JSON.parse(job.payloadJson) as {
            bookingId: string;
            submissionId: string;
            version: number;
          };
          await processDeliverableReviewSlaJob({
            bookingId: payload.bookingId,
            submissionId: payload.submissionId,
            version: payload.version,
            workerId: this.workerId,
          });
        } else if (job.jobType === 'AUTO_RELEASE_HOLD') {
          const payload = JSON.parse(job.payloadJson) as { bookingId: string };
          const gateway = new RazorpayGatewayAdapter();
          await releaseRouteHoldForBooking({
            bookingId: payload.bookingId,
            actorId: this.workerId,
            actorRole: 'SYSTEM',
            releaseAdapter: gateway,
          });
        } else if (job.jobType === 'AUTO_REFUND_DELIVERY') {
          const payload = JSON.parse(job.payloadJson) as { bookingId: string };
          const gateway = new RazorpayGatewayAdapter();
          await requestAndExecuteBookingRefund({
            bookingId: payload.bookingId,
            actorId: this.workerId,
            actorRole: 'SYSTEM',
            reason: 'Auto-refund triggered by missed delivery deadline',
            gateway,
          });
        }
        await this.queue.ack(job.dedupKey, this.workerId);
        queueJobsProcessed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Queue job failed';
        await this.queue.fail(job, scrubSecrets(msg));
      }
    }

    return { outboxProcessed, queueJobsProcessed };
  }

  start(pollIntervalMs = 2000): void {
    const loop = async () => {
      if (this.stopping) return;
      try {
        await this.runOnce();
      } catch {
        // Errors are scrubbed and logged minimally; worker stays alive
      }
      if (!this.stopping) {
        this.timer = setTimeout(loop, pollIntervalMs);
      }
    };
    this.timer = setTimeout(loop, pollIntervalMs);
  }

  async shutdown(): Promise<void> {
    this.stopping = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    await closePaymentsDb();
  }

  static async health() {
    return checkPaymentsHealth();
  }
}
