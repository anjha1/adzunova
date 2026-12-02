import crypto from 'node:crypto';
import { getPaymentsMongoClient, getPaymentsMongoDb } from './client';
import { appendPaymentAuditEvent } from './audit';
import { enqueueOutboxEvent } from './outbox';
import { MongoQueueAdapter } from './queue-port';
import { scheduleBookingPaymentTimers } from './payments';
import {
  assertValidBookingTransition,
  type BookingRecord,
  type BookingStatus,
} from './bookings';
import { AppProblemError } from '@adzunova/problem-details';

export const DELIVERABLE_SUBMISSION_KINDS = ['SCRIPT', 'DRAFT'] as const;
export type DeliverableSubmissionKind = (typeof DELIVERABLE_SUBMISSION_KINDS)[number];

export const DELIVERABLE_SUBMISSION_STATUSES = [
  'SUBMITTED',
  'APPROVED',
  'REVISION_REQUESTED',
  'SUPERSEDED',
] as const;
export type DeliverableSubmissionStatus = (typeof DELIVERABLE_SUBMISSION_STATUSES)[number];

export const LIVE_LINK_VERIFICATION_STATUSES = [
  'VERIFIED',
  'MANUAL_REVIEW_REQUIRED',
  'REJECTED',
] as const;
export type LiveLinkVerificationStatus = (typeof LIVE_LINK_VERIFICATION_STATUSES)[number];

export interface BookingDeliverySnapshot {
  deliverableType: string | null;
  platform: string | null;
  contentFormat: string | null;
  publishOnMyChannel: boolean;
  requiresLiveLink: boolean;
  scriptApprovalRequired: boolean;
  includedRevisions: number;
  deliveryDays: number;
}

export interface DeliverableSubmissionRecord {
  submissionId: string;
  bookingId: string;
  kind: DeliverableSubmissionKind;
  version: number;
  status: DeliverableSubmissionStatus;
  submittedBy: string;
  assetId: string | null;
  assetVersion: number | null;
  fileName: string | null;
  contentType: string | null;
  sizeBytes: number | null;
  scriptText: string | null;
  notes: string | null;
  reviewDecision: string | null;
  reviewReason: string | null;
  reviewedBy: string | null;
  reviewedAt: string | null;
  reviewDeadlineAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DeliverableCommentRecord {
  commentId: string;
  bookingId: string;
  submissionId: string;
  submissionVersion: number;
  authorId: string;
  authorRole: 'BRAND' | 'CREATOR' | 'SYSTEM';
  body: string;
  createdAt: string;
}

export interface LiveLinkVerificationRecord {
  verificationId: string;
  bookingId: string;
  creatorId: string;
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'OTHER';
  submittedUrl: string;
  extractedMediaId: string | null;
  status: LiveLinkVerificationStatus;
  verificationSource: 'YOUTUBE_DATA_API' | 'INSTAGRAM_GRAPH_API' | 'UNAVAILABLE';
  evidence: Record<string, unknown>;
  verifiedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const POST_FUNDING_STATUSES: readonly BookingStatus[] = [
  'FUNDS_SECURED',
  'IN_PRODUCTION',
  'SCRIPT_PENDING',
  'DRAFT_SUBMITTED',
  'REVISION_REQUESTED',
  'DRAFT_APPROVED',
  'LIVE_LINK_PENDING',
  'COMPLETED',
];

export function extractBookingDeliverySnapshot(
  booking: Pick<BookingRecord, 'quoteSnapshot' | 'itemKind'> | Record<string, unknown>
): BookingDeliverySnapshot {
  const qs =
    typeof (booking as Record<string, unknown>).quoteSnapshotJson === 'string'
      ? (JSON.parse(String((booking as Record<string, unknown>).quoteSnapshotJson || '{}')) as Record<string, unknown>)
      : (((booking as Record<string, unknown>).quoteSnapshot as Record<string, unknown>) || {});

  const deliverableType = typeof qs.deliverableType === 'string' ? qs.deliverableType : null;
  const platform = typeof qs.platform === 'string' ? qs.platform : null;
  const contentFormat = typeof qs.contentFormat === 'string' ? qs.contentFormat : null;
  const isAdCreative = deliverableType === 'AD_CREATIVE';
  const publishOnMyChannel =
    typeof qs.publishOnMyChannel === 'boolean' ? qs.publishOnMyChannel : !isAdCreative;
  const requiresLiveLink = !isAdCreative && publishOnMyChannel;
  const scriptApprovalRequired = Boolean(qs.scriptApprovalRequired ?? false);
  const includedRevisions =
    typeof qs.includedRevisions === 'number' && Number.isFinite(qs.includedRevisions)
      ? Math.max(0, Math.trunc(qs.includedRevisions))
      : 1;
  const deliveryDays =
    typeof qs.deliveryDays === 'number' && Number.isFinite(qs.deliveryDays)
      ? Math.max(1, Math.trunc(qs.deliveryDays))
      : 7;

  return {
    deliverableType,
    platform,
    contentFormat,
    publishOnMyChannel,
    requiresLiveLink,
    scriptApprovalRequired,
    includedRevisions,
    deliveryDays,
  };
}

function docToSubmission(doc: Record<string, unknown>): DeliverableSubmissionRecord {
  return {
    submissionId: String(doc.submissionId),
    bookingId: String(doc.bookingId),
    kind: String(doc.kind) as DeliverableSubmissionKind,
    version: Number(doc.version ?? 1),
    status: String(doc.status) as DeliverableSubmissionStatus,
    submittedBy: String(doc.submittedBy),
    assetId: doc.assetId ? String(doc.assetId) : null,
    assetVersion: typeof doc.assetVersion === 'number' ? doc.assetVersion : null,
    fileName: doc.fileName ? String(doc.fileName) : null,
    contentType: doc.contentType ? String(doc.contentType) : null,
    sizeBytes: typeof doc.sizeBytes === 'number' ? doc.sizeBytes : null,
    scriptText: doc.scriptText ? String(doc.scriptText) : null,
    notes: doc.notes ? String(doc.notes) : null,
    reviewDecision: doc.reviewDecision ? String(doc.reviewDecision) : null,
    reviewReason: doc.reviewReason ? String(doc.reviewReason) : null,
    reviewedBy: doc.reviewedBy ? String(doc.reviewedBy) : null,
    reviewedAt: doc.reviewedAt ? new Date(doc.reviewedAt as Date | string).toISOString() : null,
    reviewDeadlineAt: doc.reviewDeadlineAt
      ? new Date(doc.reviewDeadlineAt as Date | string).toISOString()
      : null,
    createdAt: new Date(doc.createdAt as Date | string).toISOString(),
    updatedAt: new Date(doc.updatedAt as Date | string).toISOString(),
  };
}

function docToComment(doc: Record<string, unknown>): DeliverableCommentRecord {
  return {
    commentId: String(doc.commentId),
    bookingId: String(doc.bookingId),
    submissionId: String(doc.submissionId),
    submissionVersion: Number(doc.submissionVersion ?? 1),
    authorId: String(doc.authorId),
    authorRole: String(doc.authorRole) as 'BRAND' | 'CREATOR' | 'SYSTEM',
    body: String(doc.body),
    createdAt: new Date(doc.createdAt as Date | string).toISOString(),
  };
}

function docToLiveLinkVerification(doc: Record<string, unknown>): LiveLinkVerificationRecord {
  return {
    verificationId: String(doc.verificationId),
    bookingId: String(doc.bookingId),
    creatorId: String(doc.creatorId),
    platform: String(doc.platform) as 'YOUTUBE' | 'INSTAGRAM' | 'OTHER',
    submittedUrl: String(doc.submittedUrl),
    extractedMediaId: doc.extractedMediaId ? String(doc.extractedMediaId) : null,
    status: String(doc.status) as LiveLinkVerificationStatus,
    verificationSource: String(doc.verificationSource) as
      | 'YOUTUBE_DATA_API'
      | 'INSTAGRAM_GRAPH_API'
      | 'UNAVAILABLE',
    evidence: doc.evidenceJson ? JSON.parse(String(doc.evidenceJson)) : {},
    verifiedAt: doc.verifiedAt ? new Date(doc.verifiedAt as Date | string).toISOString() : null,
    createdAt: new Date(doc.createdAt as Date | string).toISOString(),
    updatedAt: new Date(doc.updatedAt as Date | string).toISOString(),
  };
}

async function assertFundingSecuredOrThrow(
  db: Awaited<ReturnType<typeof getPaymentsMongoDb>>,
  bookingDoc: Record<string, unknown>,
  session?: Parameters<Parameters<Awaited<ReturnType<typeof getPaymentsMongoClient>>['startSession']>[0] extends never ? never : never>[0]
): Promise<void> {
  const status = String(bookingDoc.status) as BookingStatus;
  if (POST_FUNDING_STATUSES.includes(status)) {
    return;
  }

  const attempt = await db.collection('pay_payment_attempts').findOne(
    { bookingId: String(bookingDoc.bookingId), isActive: true },
    session ? { session } : undefined
  );
  if (attempt && String(attempt.holdOrSettlementStatus || '') === 'CAPTURED_NO_ROUTE') {
    throw new AppProblemError({
      status: 409,
      code: 'FUNDING_NOT_SECURED',
      title: 'Funds Protection Pending',
      detail: 'Payment received. Funds protection is pending. Creator work remains blocked until funds are secured.',
    });
  }

  throw new AppProblemError({
    status: 409,
    code: 'FUNDING_NOT_SECURED',
    title: 'Funding Not Secured',
    detail: `Booking must reach FUNDS_SECURED before creator delivery can begin (current status: ${status}).`,
  });
}

export async function startBookingWork(params: {
  bookingId: string;
  creatorId: string;
}): Promise<{ status: BookingStatus; workStartedAt: string }> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();

  try {
    let result: { status: BookingStatus; workStartedAt: string } | null = null;
    await session.withTransaction(async () => {
      const booking = await db.collection('pay_bookings').findOne(
        { bookingId: params.bookingId },
        { session }
      );
      if (!booking) {
        throw new AppProblemError({
          status: 404,
          code: 'BOOKING_NOT_FOUND',
          title: 'Booking Not Found',
          detail: `Booking ${params.bookingId} does not exist`,
        });
      }
      if (String(booking.creatorId) !== params.creatorId) {
        throw new AppProblemError({
          status: 403,
          code: 'BOOKING_FORBIDDEN',
          title: 'Forbidden',
          detail: 'Only the assigned creator may start work on this booking.',
        });
      }

      await assertFundingSecuredOrThrow(db, booking as Record<string, unknown>);

      const currentStatus = String(booking.status) as BookingStatus;
      assertValidBookingTransition(currentStatus, 'IN_PRODUCTION');

      const now = new Date();
      const updated = await db.collection('pay_bookings').findOneAndUpdate(
        {
          bookingId: params.bookingId,
          version: Number(booking.version ?? 1),
          status: currentStatus,
        },
        {
          $set: {
            status: 'IN_PRODUCTION',
            workStartedAt: now,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!updated) {
        throw new AppProblemError({
          status: 409,
          code: 'CONCURRENT_BOOKING_UPDATE',
          title: 'Concurrent Update',
          detail: 'Booking was modified concurrently. Please refresh and retry.',
        });
      }

      await db.collection('pay_booking_events').insertOne(
        {
          eventId: `bevt_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          eventType: 'WORK_STARTED',
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          fromStatus: currentStatus,
          toStatus: 'IN_PRODUCTION',
          reason: 'Creator started production',
          counterDeltaJson: null,
          createdAt: now,
        },
        { session }
      );

      await db.collection('pay_notifications').insertOne(
        {
          notifId: `notif_${crypto.randomUUID()}`,
          userId: String(booking.brandId),
          role: 'BRAND',
          type: 'BOOKING_WORK_STARTED',
          title: 'Creator started work',
          message: `${String(booking.creatorName)} has started production on "${String(booking.itemTitle)}".`,
          bookingId: params.bookingId,
          readAt: null,
          createdAt: now,
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventType: 'BOOKING_WORK_STARTED',
          aggregateType: 'Booking',
          aggregateId: params.bookingId,
          payload: { bookingId: params.bookingId, creatorId: params.creatorId },
        },
        session
      );

      await appendPaymentAuditEvent(
        {
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          action: 'BOOKING_WORK_STARTED',
          resourceType: 'Booking',
          resourceId: params.bookingId,
          payload: { fromStatus: currentStatus, toStatus: 'IN_PRODUCTION' },
        },
        session
      );

      result = { status: 'IN_PRODUCTION', workStartedAt: now.toISOString() };
    });

    if (!result) throw new Error('Start work transaction produced no result');
    return result;
  } finally {
    await session.endSession();
  }
}

export async function submitDeliverableScript(params: {
  bookingId: string;
  creatorId: string;
  scriptText: string;
  notes?: string;
}): Promise<{ submission: DeliverableSubmissionRecord; bookingStatus: BookingStatus }> {
  const cleanScript = params.scriptText.trim();
  if (cleanScript.length < 10) {
    throw new AppProblemError({
      status: 400,
      code: 'INVALID_SCRIPT_SUBMISSION',
      title: 'Script Too Short',
      detail: 'Script submission must be at least 10 characters.',
    });
  }

  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();

  try {
    let out: { submission: DeliverableSubmissionRecord; bookingStatus: BookingStatus } | null = null;
    await session.withTransaction(async () => {
      const booking = await db.collection('pay_bookings').findOne(
        { bookingId: params.bookingId },
        { session }
      );
      if (!booking) {
        throw new AppProblemError({
          status: 404,
          code: 'BOOKING_NOT_FOUND',
          title: 'Booking Not Found',
          detail: `Booking ${params.bookingId} does not exist`,
        });
      }
      if (String(booking.creatorId) !== params.creatorId) {
        throw new AppProblemError({
          status: 403,
          code: 'BOOKING_FORBIDDEN',
          title: 'Forbidden',
          detail: 'Only the assigned creator may submit a script.',
        });
      }

      await assertFundingSecuredOrThrow(db, booking as Record<string, unknown>);
      const snapshot = extractBookingDeliverySnapshot(booking as Record<string, unknown>);
      if (!snapshot.scriptApprovalRequired) {
        throw new AppProblemError({
          status: 409,
          code: 'SCRIPT_APPROVAL_NOT_REQUIRED',
          title: 'Script Not Required',
          detail: 'This booking does not require script approval before draft delivery.',
        });
      }

      const currentStatus = String(booking.status) as BookingStatus;
      assertValidBookingTransition(currentStatus, 'SCRIPT_PENDING');

      const now = new Date();
      await db.collection('pay_deliverable_submissions').updateMany(
        { bookingId: params.bookingId, kind: 'SCRIPT', status: 'SUBMITTED' },
        { $set: { status: 'SUPERSEDED', updatedAt: now } },
        { session }
      );

      const latest = await db
        .collection('pay_deliverable_submissions')
        .find({ bookingId: params.bookingId, kind: 'SCRIPT' }, { session })
        .sort({ version: -1 })
        .limit(1)
        .toArray();
      const nextVersion = (Number(latest[0]?.version ?? 0) || 0) + 1;

      const subDoc = {
        submissionId: `sub_${crypto.randomUUID()}`,
        bookingId: params.bookingId,
        kind: 'SCRIPT',
        version: nextVersion,
        status: 'SUBMITTED',
        submittedBy: params.creatorId,
        assetId: null,
        assetVersion: null,
        fileName: null,
        contentType: null,
        sizeBytes: null,
        scriptText: cleanScript,
        notes: params.notes?.trim() || null,
        reviewDecision: null,
        reviewReason: null,
        reviewedBy: null,
        reviewedAt: null,
        reviewDeadlineAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await db.collection('pay_deliverable_submissions').insertOne(subDoc, { session });

      const updated = await db.collection('pay_bookings').findOneAndUpdate(
        {
          bookingId: params.bookingId,
          version: Number(booking.version ?? 1),
          status: currentStatus,
        },
        {
          $set: { status: 'SCRIPT_PENDING', updatedAt: now },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!updated) {
        throw new AppProblemError({
          status: 409,
          code: 'CONCURRENT_BOOKING_UPDATE',
          title: 'Concurrent Update',
          detail: 'Booking was modified concurrently.',
        });
      }

      await db.collection('pay_booking_events').insertOne(
        {
          eventId: `bevt_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          eventType: 'SCRIPT_SUBMITTED',
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          fromStatus: currentStatus,
          toStatus: 'SCRIPT_PENDING',
          reason: `Script v${nextVersion} submitted for approval`,
          counterDeltaJson: null,
          createdAt: now,
        },
        { session }
      );

      await db.collection('pay_notifications').insertOne(
        {
          notifId: `notif_${crypto.randomUUID()}`,
          userId: String(booking.brandId),
          role: 'BRAND',
          type: 'BOOKING_SCRIPT_SUBMITTED',
          title: 'Script submitted for approval',
          message: `Script v${nextVersion} is ready for your review on "${String(booking.itemTitle)}".`,
          bookingId: params.bookingId,
          readAt: null,
          createdAt: now,
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventType: 'BOOKING_SCRIPT_SUBMITTED',
          aggregateType: 'Booking',
          aggregateId: params.bookingId,
          payload: {
            bookingId: params.bookingId,
            submissionId: subDoc.submissionId,
            version: nextVersion,
          },
        },
        session
      );

      await appendPaymentAuditEvent(
        {
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          action: 'DELIVERABLE_SCRIPT_SUBMITTED',
          resourceType: 'Booking',
          resourceId: params.bookingId,
          payload: { submissionId: subDoc.submissionId, version: nextVersion },
        },
        session
      );

      out = { submission: docToSubmission(subDoc), bookingStatus: 'SCRIPT_PENDING' };
    });

    if (!out) throw new Error('Script submission transaction produced no result');
    return out;
  } finally {
    await session.endSession();
  }
}

export async function submitDeliverableDraft(params: {
  bookingId: string;
  creatorId: string;
  assetId: string;
  assetVersion: number;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  notes?: string;
  reviewSlaHours?: number;
}): Promise<{ submission: DeliverableSubmissionRecord; bookingStatus: BookingStatus }> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();
  const slaHours = Math.max(1, params.reviewSlaHours ?? 120);

  try {
    let out: { submission: DeliverableSubmissionRecord; bookingStatus: BookingStatus } | null = null;
    await session.withTransaction(async () => {
      const booking = await db.collection('pay_bookings').findOne(
        { bookingId: params.bookingId },
        { session }
      );
      if (!booking) {
        throw new AppProblemError({
          status: 404,
          code: 'BOOKING_NOT_FOUND',
          title: 'Booking Not Found',
          detail: `Booking ${params.bookingId} does not exist`,
        });
      }
      if (String(booking.creatorId) !== params.creatorId) {
        throw new AppProblemError({
          status: 403,
          code: 'BOOKING_FORBIDDEN',
          title: 'Forbidden',
          detail: 'Only the assigned creator may submit a deliverable draft.',
        });
      }

      await assertFundingSecuredOrThrow(db, booking as Record<string, unknown>);
      const snapshot = extractBookingDeliverySnapshot(booking as Record<string, unknown>);
      if (snapshot.scriptApprovalRequired) {
        const approvedScript = await db.collection('pay_deliverable_submissions').findOne(
          { bookingId: params.bookingId, kind: 'SCRIPT', status: 'APPROVED' },
          { session }
        );
        if (!approvedScript) {
          throw new AppProblemError({
            status: 409,
            code: 'SCRIPT_APPROVAL_REQUIRED',
            title: 'Script Approval Required',
            detail: 'Brand must approve the script before you can submit a draft video.',
          });
        }
      }

      const currentStatus = String(booking.status) as BookingStatus;
      assertValidBookingTransition(currentStatus, 'DRAFT_SUBMITTED');

      const now = new Date();
      const reviewDeadlineAt = new Date(now.getTime() + slaHours * 3600 * 1000);

      await db.collection('pay_deliverable_submissions').updateMany(
        { bookingId: params.bookingId, kind: 'DRAFT', status: 'SUBMITTED' },
        { $set: { status: 'SUPERSEDED', updatedAt: now } },
        { session }
      );

      const latest = await db
        .collection('pay_deliverable_submissions')
        .find({ bookingId: params.bookingId, kind: 'DRAFT' }, { session })
        .sort({ version: -1 })
        .limit(1)
        .toArray();
      const nextVersion = (Number(latest[0]?.version ?? 0) || 0) + 1;

      const subDoc = {
        submissionId: `sub_${crypto.randomUUID()}`,
        bookingId: params.bookingId,
        kind: 'DRAFT',
        version: nextVersion,
        status: 'SUBMITTED',
        submittedBy: params.creatorId,
        assetId: params.assetId,
        assetVersion: params.assetVersion,
        fileName: params.fileName,
        contentType: params.contentType,
        sizeBytes: params.sizeBytes,
        scriptText: null,
        notes: params.notes?.trim() || null,
        reviewDecision: null,
        reviewReason: null,
        reviewedBy: null,
        reviewedAt: null,
        reviewDeadlineAt,
        createdAt: now,
        updatedAt: now,
      };
      await db.collection('pay_deliverable_submissions').insertOne(subDoc, { session });

      const updated = await db.collection('pay_bookings').findOneAndUpdate(
        {
          bookingId: params.bookingId,
          version: Number(booking.version ?? 1),
          status: currentStatus,
        },
        {
          $set: { status: 'DRAFT_SUBMITTED', updatedAt: now },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!updated) {
        throw new AppProblemError({
          status: 409,
          code: 'CONCURRENT_BOOKING_UPDATE',
          title: 'Concurrent Update',
          detail: 'Booking was modified concurrently.',
        });
      }

      await db.collection('pay_booking_events').insertOne(
        {
          eventId: `bevt_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          eventType: 'DRAFT_SUBMITTED',
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          fromStatus: currentStatus,
          toStatus: 'DRAFT_SUBMITTED',
          reason: `Draft v${nextVersion} submitted (${params.fileName})`,
          counterDeltaJson: null,
          createdAt: now,
        },
        { session }
      );

      await db.collection('pay_notifications').insertOne(
        {
          notifId: `notif_${crypto.randomUUID()}`,
          userId: String(booking.brandId),
          role: 'BRAND',
          type: 'BOOKING_DRAFT_SUBMITTED',
          title: `Draft v${nextVersion} submitted`,
          message: `Creator submitted draft v${nextVersion} for "${String(booking.itemTitle)}".`,
          bookingId: params.bookingId,
          readAt: null,
          createdAt: now,
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventType: 'BOOKING_DRAFT_SUBMITTED',
          aggregateType: 'Booking',
          aggregateId: params.bookingId,
          payload: {
            bookingId: params.bookingId,
            submissionId: subDoc.submissionId,
            version: nextVersion,
            assetId: params.assetId,
            assetVersion: params.assetVersion,
          },
        },
        session
      );

      await appendPaymentAuditEvent(
        {
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          action: 'DELIVERABLE_DRAFT_SUBMITTED',
          resourceType: 'Booking',
          resourceId: params.bookingId,
          payload: {
            submissionId: subDoc.submissionId,
            version: nextVersion,
            assetId: params.assetId,
            assetVersion: params.assetVersion,
          },
        },
        session
      );

      out = { submission: docToSubmission(subDoc), bookingStatus: 'DRAFT_SUBMITTED' };
    });

    const draftResult = out as {
      submission: DeliverableSubmissionRecord;
      bookingStatus: BookingStatus;
    } | null;
    if (!draftResult) throw new Error('Draft submission transaction produced no result');
    const queue = new MongoQueueAdapter();
    await queue.enqueue({
      queueName: 'payments_default',
      jobType: 'DELIVERABLE_REVIEW_SLA',
      dedupKey: `review_sla:${params.bookingId}:v${draftResult.submission.version}`,
      payload: {
        bookingId: params.bookingId,
        submissionId: draftResult.submission.submissionId,
        version: draftResult.submission.version,
      },
      runAt: draftResult.submission.reviewDeadlineAt
        ? new Date(draftResult.submission.reviewDeadlineAt)
        : new Date(Date.now() + slaHours * 3600 * 1000),
    });
    return draftResult;
  } finally {
    await session.endSession();
  }
}

export async function reviewDeliverableSubmission(params: {
  bookingId: string;
  brandId: string;
  submissionId: string;
  expectedVersion: number;
  decision: 'APPROVED' | 'REVISION_REQUESTED';
  reason?: string;
  comment?: string;
}): Promise<{
  submission: DeliverableSubmissionRecord;
  bookingStatus: BookingStatus;
  revisionsUsed: number;
  includedRevisions: number;
}> {
  const cleanReason = params.reason?.trim() || '';
  if (params.decision === 'REVISION_REQUESTED' && cleanReason.length < 3) {
    throw new AppProblemError({
      status: 400,
      code: 'REVISION_REASON_REQUIRED',
      title: 'Revision Reason Required',
      detail: 'Please provide a clear reason when requesting a revision.',
    });
  }

  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();

  try {
    let out: {
      submission: DeliverableSubmissionRecord;
      bookingStatus: BookingStatus;
      revisionsUsed: number;
      includedRevisions: number;
    } | null = null;

    await session.withTransaction(async () => {
      const booking = await db.collection('pay_bookings').findOne(
        { bookingId: params.bookingId },
        { session }
      );
      if (!booking) {
        throw new AppProblemError({
          status: 404,
          code: 'BOOKING_NOT_FOUND',
          title: 'Booking Not Found',
          detail: `Booking ${params.bookingId} does not exist`,
        });
      }
      if (String(booking.brandId) !== params.brandId) {
        throw new AppProblemError({
          status: 403,
          code: 'BOOKING_FORBIDDEN',
          title: 'Forbidden',
          detail: 'Only the brand on this booking may review deliverables.',
        });
      }

      const sub = await db.collection('pay_deliverable_submissions').findOne(
        { bookingId: params.bookingId, submissionId: params.submissionId },
        { session }
      );
      if (!sub) {
        throw new AppProblemError({
          status: 404,
          code: 'SUBMISSION_NOT_FOUND',
          title: 'Submission Not Found',
          detail: `Deliverable submission ${params.submissionId} was not found.`,
        });
      }

      if (Number(sub.version) !== params.expectedVersion || String(sub.status) !== 'SUBMITTED') {
        throw new AppProblemError({
          status: 409,
          code: 'STALE_OR_CONCURRENT_REVIEW',
          title: 'Stale or Concurrent Review',
          detail: `Submission v${sub.version} is already ${String(sub.status)} and cannot be reviewed again.`,
        });
      }

      const kind = String(sub.kind) as DeliverableSubmissionKind;
      const currentStatus = String(booking.status) as BookingStatus;
      const expectedBookingStatus: BookingStatus =
        kind === 'SCRIPT' ? 'SCRIPT_PENDING' : 'DRAFT_SUBMITTED';
      if (currentStatus !== expectedBookingStatus) {
        throw new AppProblemError({
          status: 409,
          code: 'ILLEGAL_BOOKING_TRANSITION',
          title: 'Illegal Booking State',
          detail: `Cannot review ${kind} while booking is in ${currentStatus}.`,
        });
      }

      const snapshot = extractBookingDeliverySnapshot(booking as Record<string, unknown>);
      const revisionsUsed = Number(booking.revisionsUsed ?? 0);
      const now = new Date();
      let nextRevisionsUsed = revisionsUsed;
      let targetStatus: BookingStatus;

      if (params.decision === 'REVISION_REQUESTED') {
        if (kind === 'DRAFT' && revisionsUsed >= snapshot.includedRevisions) {
          throw new AppProblemError({
            status: 409,
            code: 'REVISION_LIMIT_EXCEEDED',
            title: 'Included Revisions Exhausted',
            detail:
              'Included revisions are exhausted. Paid extra revisions are unavailable; approve this draft or escalate to support.',
          });
        }
        if (kind === 'DRAFT') {
          nextRevisionsUsed = revisionsUsed + 1;
          assertValidBookingTransition(currentStatus, 'REVISION_REQUESTED');
          targetStatus = 'REVISION_REQUESTED';
        } else {
          assertValidBookingTransition(currentStatus, 'IN_PRODUCTION');
          targetStatus = 'IN_PRODUCTION';
        }
      } else {
        if (kind === 'SCRIPT') {
          assertValidBookingTransition(currentStatus, 'IN_PRODUCTION');
          targetStatus = 'IN_PRODUCTION';
        } else {
          assertValidBookingTransition(currentStatus, 'DRAFT_APPROVED');
          const finalStatus: BookingStatus = snapshot.requiresLiveLink
            ? 'LIVE_LINK_PENDING'
            : 'COMPLETED';
          assertValidBookingTransition('DRAFT_APPROVED', finalStatus);
          targetStatus = finalStatus;
        }
      }

      const updatedSub = await db.collection('pay_deliverable_submissions').findOneAndUpdate(
        {
          bookingId: params.bookingId,
          submissionId: params.submissionId,
          version: params.expectedVersion,
          status: 'SUBMITTED',
        },
        {
          $set: {
            status: params.decision,
            reviewDecision: params.decision,
            reviewReason: cleanReason || null,
            reviewedBy: params.brandId,
            reviewedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: 'after', session }
      );
      if (!updatedSub) {
        throw new AppProblemError({
          status: 409,
          code: 'STALE_OR_CONCURRENT_REVIEW',
          title: 'Stale or Concurrent Review',
          detail: 'Submission was already reviewed concurrently.',
        });
      }

      const bookingSet: Record<string, unknown> = {
        status: targetStatus,
        revisionsUsed: nextRevisionsUsed,
        updatedAt: now,
      };
      if (targetStatus === 'COMPLETED') {
        bookingSet.completedAt = now;
        bookingSet.isOpen = false;
      }

      const updatedBooking = await db.collection('pay_bookings').findOneAndUpdate(
        {
          bookingId: params.bookingId,
          version: Number(booking.version ?? 1),
          status: currentStatus,
        },
        {
          $set: bookingSet,
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );
      if (!updatedBooking) {
        throw new AppProblemError({
          status: 409,
          code: 'CONCURRENT_BOOKING_UPDATE',
          title: 'Concurrent Update',
          detail: 'Booking was modified concurrently.',
        });
      }

      if (params.comment && params.comment.trim().length > 0) {
        await db.collection('pay_deliverable_comments').insertOne(
          {
            commentId: `cmt_${crypto.randomUUID()}`,
            bookingId: params.bookingId,
            submissionId: params.submissionId,
            submissionVersion: params.expectedVersion,
            authorId: params.brandId,
            authorRole: 'BRAND',
            body: params.comment.trim(),
            createdAt: now,
          },
          { session }
        );
      }

      if (kind === 'DRAFT' && params.decision === 'APPROVED') {
        await db.collection('pay_booking_events').insertMany(
          [
            {
              eventId: `bevt_${crypto.randomUUID()}`,
              bookingId: params.bookingId,
              eventType: 'DRAFT_APPROVED',
              actorId: params.brandId,
              actorRole: 'BRAND',
              fromStatus: currentStatus,
              toStatus: 'DRAFT_APPROVED',
              reason: cleanReason || `Draft v${params.expectedVersion} approved`,
              counterDeltaJson: null,
              createdAt: now,
            },
            {
              eventId: `bevt_${crypto.randomUUID()}`,
              bookingId: params.bookingId,
              eventType: targetStatus === 'COMPLETED' ? 'BOOKING_COMPLETED' : 'LIVE_LINK_REQUESTED',
              actorId: 'SYSTEM',
              actorRole: 'SYSTEM',
              fromStatus: 'DRAFT_APPROVED',
              toStatus: targetStatus,
              reason:
                targetStatus === 'COMPLETED'
                  ? 'Brand-use Ad Creative approved and completed'
                  : 'Awaiting creator live post link verification',
              counterDeltaJson: null,
              createdAt: now,
            },
          ],
          { session }
        );
      } else {
        await db.collection('pay_booking_events').insertOne(
          {
            eventId: `bevt_${crypto.randomUUID()}`,
            bookingId: params.bookingId,
            eventType: `${kind}_${params.decision}`,
            actorId: params.brandId,
            actorRole: 'BRAND',
            fromStatus: currentStatus,
            toStatus: targetStatus,
            reason: cleanReason || `${kind} v${params.expectedVersion} ${params.decision}`,
            counterDeltaJson: null,
            createdAt: now,
          },
          { session }
        );
      }

      await db.collection('pay_notifications').insertOne(
        {
          notifId: `notif_${crypto.randomUUID()}`,
          userId: String(booking.creatorId),
          role: 'CREATOR',
          type: `BOOKING_${kind}_${params.decision}`,
          title:
            params.decision === 'APPROVED'
              ? `${kind === 'SCRIPT' ? 'Script' : 'Draft'} v${params.expectedVersion} approved`
              : `Revision requested on ${kind.toLowerCase()} v${params.expectedVersion}`,
          message:
            params.decision === 'APPROVED'
              ? targetStatus === 'LIVE_LINK_PENDING'
                ? 'Draft approved. Publish your post and submit the live link for verification.'
                : targetStatus === 'COMPLETED'
                  ? 'Draft approved. Booking is now marked COMPLETED.'
                  : 'Script approved. You may now upload your deliverable draft.'
              : `Brand requested a revision: ${cleanReason}`,
          bookingId: params.bookingId,
          readAt: null,
          createdAt: now,
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventType: `BOOKING_${kind}_${params.decision}`,
          aggregateType: 'Booking',
          aggregateId: params.bookingId,
          payload: {
            bookingId: params.bookingId,
            submissionId: params.submissionId,
            version: params.expectedVersion,
            decision: params.decision,
            toStatus: targetStatus,
            revisionsUsed: nextRevisionsUsed,
          },
        },
        session
      );

      await appendPaymentAuditEvent(
        {
          actorId: params.brandId,
          actorRole: 'BRAND',
          action: `DELIVERABLE_${kind}_${params.decision}`,
          resourceType: 'Booking',
          resourceId: params.bookingId,
          reason: cleanReason || undefined,
          payload: {
            submissionId: params.submissionId,
            version: params.expectedVersion,
            toStatus: targetStatus,
            revisionsUsed: nextRevisionsUsed,
          },
        },
        session
      );

      out = {
        submission: docToSubmission(updatedSub as Record<string, unknown>),
        bookingStatus: targetStatus,
        revisionsUsed: nextRevisionsUsed,
        includedRevisions: snapshot.includedRevisions,
      };
    });

    if (!out) throw new Error('Review transaction produced no result');
    if ((out as { bookingStatus: BookingStatus }).bookingStatus === 'COMPLETED') {
      await scheduleBookingPaymentTimers({ bookingId: params.bookingId });
    }
    return out;
  } finally {
    await session.endSession();
  }
}

export async function addDeliverableComment(params: {
  bookingId: string;
  submissionId: string;
  expectedVersion: number;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
  body: string;
}): Promise<DeliverableCommentRecord> {
  const cleanBody = params.body.trim();
  if (!cleanBody) {
    throw new AppProblemError({
      status: 400,
      code: 'EMPTY_COMMENT',
      title: 'Empty Comment',
      detail: 'Comment text cannot be empty.',
    });
  }

  const db = await getPaymentsMongoDb();
  const booking = await db.collection('pay_bookings').findOne({ bookingId: params.bookingId });
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} does not exist`,
    });
  }
  if (
    (params.actorRole === 'BRAND' && String(booking.brandId) !== params.actorId) ||
    (params.actorRole === 'CREATOR' && String(booking.creatorId) !== params.actorId)
  ) {
    throw new AppProblemError({
      status: 403,
      code: 'BOOKING_FORBIDDEN',
      title: 'Forbidden',
      detail: 'You are not a participant on this booking.',
    });
  }

  const sub = await db.collection('pay_deliverable_submissions').findOne({
    bookingId: params.bookingId,
    submissionId: params.submissionId,
  });
  if (!sub) {
    throw new AppProblemError({
      status: 404,
      code: 'SUBMISSION_NOT_FOUND',
      title: 'Submission Not Found',
      detail: `Submission ${params.submissionId} does not exist.`,
    });
  }
  if (Number(sub.version) !== params.expectedVersion) {
    throw new AppProblemError({
      status: 409,
      code: 'STALE_SUBMISSION_VERSION',
      title: 'Stale Submission Version',
      detail: `Comment targeted v${params.expectedVersion}, but submission is v${sub.version}.`,
    });
  }

  const now = new Date();
  const commentDoc = {
    commentId: `cmt_${crypto.randomUUID()}`,
    bookingId: params.bookingId,
    submissionId: params.submissionId,
    submissionVersion: params.expectedVersion,
    authorId: params.actorId,
    authorRole: params.actorRole,
    body: cleanBody,
    createdAt: now,
  };
  await db.collection('pay_deliverable_comments').insertOne(commentDoc);
  return docToComment(commentDoc);
}

export async function processDeliverableReviewSlaJob(params: {
  bookingId: string;
  submissionId: string;
  version: number;
  workerId: string;
}): Promise<{ outcome: 'AUTO_APPROVED' | 'SKIPPED_FROZEN' | 'SKIPPED_STALE'; bookingStatus?: BookingStatus }> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();

  try {
    let result: {
      outcome: 'AUTO_APPROVED' | 'SKIPPED_FROZEN' | 'SKIPPED_STALE';
      bookingStatus?: BookingStatus;
    } = { outcome: 'SKIPPED_STALE' };

    await session.withTransaction(async () => {
      const booking = await db.collection('pay_bookings').findOne(
        { bookingId: params.bookingId },
        { session }
      );
      if (!booking) {
        result = { outcome: 'SKIPPED_STALE' };
        return;
      }
      if (Boolean(booking.isFrozen)) {
        result = { outcome: 'SKIPPED_FROZEN', bookingStatus: String(booking.status) as BookingStatus };
        return;
      }

      const sub = await db.collection('pay_deliverable_submissions').findOne(
        { bookingId: params.bookingId, submissionId: params.submissionId },
        { session }
      );
      if (
        String(booking.status) !== 'DRAFT_SUBMITTED' ||
        !sub ||
        String(sub.kind) !== 'DRAFT' ||
        String(sub.status) !== 'SUBMITTED' ||
        Number(sub.version) !== params.version
      ) {
        result = { outcome: 'SKIPPED_STALE', bookingStatus: String(booking.status) as BookingStatus };
        return;
      }

      const snapshot = extractBookingDeliverySnapshot(booking as Record<string, unknown>);
      const targetStatus: BookingStatus = snapshot.requiresLiveLink
        ? 'LIVE_LINK_PENDING'
        : 'COMPLETED';
      assertValidBookingTransition('DRAFT_SUBMITTED', 'DRAFT_APPROVED');
      assertValidBookingTransition('DRAFT_APPROVED', targetStatus);

      const now = new Date();
      await db.collection('pay_deliverable_submissions').updateOne(
        {
          bookingId: params.bookingId,
          submissionId: params.submissionId,
          version: params.version,
          status: 'SUBMITTED',
        },
        {
          $set: {
            status: 'APPROVED',
            reviewDecision: 'APPROVED',
            reviewReason: 'Auto-approved after review SLA elapsed',
            reviewedBy: params.workerId,
            reviewedAt: now,
            updatedAt: now,
          },
        },
        { session }
      );

      const bookingSet: Record<string, unknown> = { status: targetStatus, updatedAt: now };
      if (targetStatus === 'COMPLETED') {
        bookingSet.completedAt = now;
        bookingSet.isOpen = false;
      }
      await db.collection('pay_bookings').updateOne(
        { bookingId: params.bookingId, version: Number(booking.version ?? 1), isFrozen: { $ne: true } },
        { $set: bookingSet, $inc: { version: 1 } },
        { session }
      );

      await db.collection('pay_booking_events').insertOne(
        {
          eventId: `bevt_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          eventType: 'DRAFT_AUTO_APPROVED_SLA',
          actorId: params.workerId,
          actorRole: 'SYSTEM',
          fromStatus: 'DRAFT_SUBMITTED',
          toStatus: targetStatus,
          reason: `Auto-approved Draft v${params.version} after review SLA`,
          counterDeltaJson: null,
          createdAt: now,
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventType: 'BOOKING_DRAFT_AUTO_APPROVED',
          aggregateType: 'Booking',
          aggregateId: params.bookingId,
          payload: {
            bookingId: params.bookingId,
            submissionId: params.submissionId,
            version: params.version,
            toStatus: targetStatus,
          },
        },
        session
      );

      await appendPaymentAuditEvent(
        {
          actorId: params.workerId,
          actorRole: 'SYSTEM',
          action: 'DELIVERABLE_REVIEW_SLA_AUTO_APPROVED',
          resourceType: 'Booking',
          resourceId: params.bookingId,
          payload: {
            submissionId: params.submissionId,
            version: params.version,
            toStatus: targetStatus,
          },
        },
        session
      );

      result = { outcome: 'AUTO_APPROVED', bookingStatus: targetStatus };
    });

    if ((result as { bookingStatus?: BookingStatus }).bookingStatus === 'COMPLETED') {
      await scheduleBookingPaymentTimers({ bookingId: params.bookingId });
    }
    return result;
  } finally {
    await session.endSession();
  }
}

export async function recordLiveLinkVerificationResult(params: {
  bookingId: string;
  creatorId: string;
  platform: 'YOUTUBE' | 'INSTAGRAM' | 'OTHER';
  submittedUrl: string;
  extractedMediaId: string | null;
  status: LiveLinkVerificationStatus;
  verificationSource: 'YOUTUBE_DATA_API' | 'INSTAGRAM_GRAPH_API' | 'UNAVAILABLE';
  evidence: Record<string, unknown>;
}): Promise<{ verification: LiveLinkVerificationRecord; bookingStatus: BookingStatus }> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();

  try {
    let out: { verification: LiveLinkVerificationRecord; bookingStatus: BookingStatus } | null = null;

    await session.withTransaction(async () => {
      const booking = await db.collection('pay_bookings').findOne(
        { bookingId: params.bookingId },
        { session }
      );
      if (!booking) {
        throw new AppProblemError({
          status: 404,
          code: 'BOOKING_NOT_FOUND',
          title: 'Booking Not Found',
          detail: `Booking ${params.bookingId} does not exist`,
        });
      }
      if (String(booking.creatorId) !== params.creatorId) {
        throw new AppProblemError({
          status: 403,
          code: 'BOOKING_FORBIDDEN',
          title: 'Forbidden',
          detail: 'Only the assigned creator may submit the live link.',
        });
      }

      await assertFundingSecuredOrThrow(db, booking as Record<string, unknown>);
      const currentStatus = String(booking.status) as BookingStatus;
      if (currentStatus !== 'LIVE_LINK_PENDING') {
        throw new AppProblemError({
          status: 409,
          code: 'ILLEGAL_BOOKING_TRANSITION',
          title: 'Live Link Not Expected',
          detail: `Live link can only be submitted in LIVE_LINK_PENDING (current status: ${currentStatus}).`,
        });
      }

      const now = new Date();
      const verifDoc = {
        verificationId: `llv_${crypto.randomUUID()}`,
        bookingId: params.bookingId,
        creatorId: params.creatorId,
        platform: params.platform,
        submittedUrl: params.submittedUrl,
        extractedMediaId: params.extractedMediaId,
        status: params.status,
        verificationSource: params.verificationSource,
        evidenceJson: JSON.stringify(params.evidence),
        verifiedAt: params.status === 'VERIFIED' ? now : null,
        createdAt: now,
        updatedAt: now,
      };
      await db.collection('pay_live_link_verifications').insertOne(verifDoc, { session });

      let nextStatus: BookingStatus = 'LIVE_LINK_PENDING';
      if (params.status === 'VERIFIED') {
        assertValidBookingTransition('LIVE_LINK_PENDING', 'COMPLETED');
        nextStatus = 'COMPLETED';
        await db.collection('pay_bookings').findOneAndUpdate(
          {
            bookingId: params.bookingId,
            version: Number(booking.version ?? 1),
            status: 'LIVE_LINK_PENDING',
          },
          {
            $set: { status: 'COMPLETED', completedAt: now, isOpen: false, updatedAt: now },
            $inc: { version: 1 },
          },
          { session }
        );
      }

      await db.collection('pay_booking_events').insertOne(
        {
          eventId: `bevt_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          eventType:
            params.status === 'VERIFIED'
              ? 'LIVE_LINK_VERIFIED_COMPLETED'
              : 'LIVE_LINK_MANUAL_REVIEW_REQUIRED',
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          fromStatus: 'LIVE_LINK_PENDING',
          toStatus: nextStatus,
          reason:
            params.status === 'VERIFIED'
              ? `Verified ${params.platform} post via ${params.verificationSource}`
              : 'Manual review required — automated social verification unavailable or inconclusive',
          counterDeltaJson: null,
          createdAt: now,
        },
        { session }
      );

      await db.collection('pay_notifications').insertOne(
        {
          notifId: `notif_${crypto.randomUUID()}`,
          userId: String(booking.brandId),
          role: 'BRAND',
          type:
            params.status === 'VERIFIED'
              ? 'BOOKING_COMPLETED_LIVE_VERIFIED'
              : 'BOOKING_LIVE_LINK_MANUAL_REVIEW',
          title:
            params.status === 'VERIFIED'
              ? 'Live post verified — booking completed'
              : 'Live link submitted — manual review required',
          message:
            params.status === 'VERIFIED'
              ? `Creator's live post on ${params.platform} was verified.`
              : `Creator submitted ${params.submittedUrl}. Manual review required.`,
          bookingId: params.bookingId,
          readAt: null,
          createdAt: now,
        },
        { session }
      );

      await enqueueOutboxEvent(
        {
          eventType:
            params.status === 'VERIFIED'
              ? 'BOOKING_LIVE_LINK_VERIFIED'
              : 'BOOKING_LIVE_LINK_MANUAL_REVIEW_REQUIRED',
          aggregateType: 'Booking',
          aggregateId: params.bookingId,
          payload: {
            bookingId: params.bookingId,
            verificationId: verifDoc.verificationId,
            status: params.status,
            platform: params.platform,
            toStatus: nextStatus,
          },
        },
        session
      );

      await appendPaymentAuditEvent(
        {
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          action:
            params.status === 'VERIFIED'
              ? 'LIVE_LINK_VERIFIED'
              : 'LIVE_LINK_MANUAL_REVIEW_REQUIRED',
          resourceType: 'Booking',
          resourceId: params.bookingId,
          payload: {
            verificationId: verifDoc.verificationId,
            platform: params.platform,
            verificationSource: params.verificationSource,
            status: params.status,
          },
        },
        session
      );

      out = {
        verification: docToLiveLinkVerification(verifDoc),
        bookingStatus: nextStatus,
      };
    });

    if (!out) throw new Error('Live link verification transaction produced no result');
    if ((out as { bookingStatus: BookingStatus }).bookingStatus === 'COMPLETED') {
      await scheduleBookingPaymentTimers({ bookingId: params.bookingId });
    }
    return out;
  } finally {
    await session.endSession();
  }
}

export async function getBookingDeliveryState(bookingId: string) {
  const db = await getPaymentsMongoDb();
  const booking = await db.collection('pay_bookings').findOne({ bookingId });
  if (!booking) return null;

  const snapshot = extractBookingDeliverySnapshot(booking as Record<string, unknown>);
  const [subDocs, commentDocs, verifDocs] = await Promise.all([
    db
      .collection('pay_deliverable_submissions')
      .find({ bookingId })
      .sort({ kind: 1, version: -1 })
      .toArray(),
    db
      .collection('pay_deliverable_comments')
      .find({ bookingId })
      .sort({ createdAt: 1 })
      .toArray(),
    db
      .collection('pay_live_link_verifications')
      .find({ bookingId })
      .sort({ createdAt: -1 })
      .toArray(),
  ]);

  return {
    bookingId,
    bookingStatus: String(booking.status) as BookingStatus,
    snapshot,
    revisionsUsed: Number(booking.revisionsUsed ?? 0),
    includedRevisions: snapshot.includedRevisions,
    isFrozen: Boolean(booking.isFrozen ?? false),
    freezeReason: booking.freezeReason ? String(booking.freezeReason) : null,
    submissions: subDocs.map((d) => docToSubmission(d as Record<string, unknown>)),
    comments: commentDocs.map((d) => docToComment(d as Record<string, unknown>)),
    liveLinkVerifications: verifDocs.map((d) =>
      docToLiveLinkVerification(d as Record<string, unknown>)
    ),
  };
}
