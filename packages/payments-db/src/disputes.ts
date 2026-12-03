import crypto from 'node:crypto';
import { AppProblemError } from '@adzunova/problem-details';
import { getPaymentsMongoClient, getPaymentsMongoDb } from './client';
import { appendPaymentAuditEvent } from './audit';
import { releaseRouteHoldForBooking, requestAndExecuteBookingRefund } from './payments';

export const DISPUTE_STATUSES = [
  'OPEN',
  'UNDER_REVIEW',
  'RESOLVED_RELEASE',
  'RESOLVED_REFUND',
  'RESOLVED_PARTIAL_REFUND',
  'DISMISSED',
] as const;

export type DisputeStatus = (typeof DISPUTE_STATUSES)[number];

export interface DisputeRecord {
  disputeId: string;
  bookingId: string;
  brandId: string;
  creatorId: string;
  openedByUserId: string;
  openedByRole: 'BRAND' | 'CREATOR';
  reason: string;
  description: string;
  evidenceAssetIds: string[];
  status: DisputeStatus;
  makerAdminId: string | null;
  checkerAdminId: string | null;
  resolutionNotes: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

const ELIGIBLE_DISPUTE_BOOKING_STATUSES = new Set([
  'FUNDS_SECURED',
  'IN_PRODUCTION',
  'SCRIPT_PENDING',
  'DRAFT_SUBMITTED',
  'REVISION_REQUESTED',
  'DRAFT_APPROVED',
  'LIVE_LINK_PENDING',
  'COMPLETED',
]);

function docToDispute(doc: Record<string, unknown>): DisputeRecord {
  return {
    disputeId: String(doc.disputeId),
    bookingId: String(doc.bookingId),
    brandId: String(doc.brandId),
    creatorId: String(doc.creatorId),
    openedByUserId: String(doc.openedByUserId),
    openedByRole: doc.openedByRole === 'CREATOR' ? 'CREATOR' : 'BRAND',
    reason: String(doc.reason),
    description: String(doc.description),
    evidenceAssetIds: Array.isArray(doc.evidenceAssetIds)
      ? doc.evidenceAssetIds.map((x) => String(x))
      : [],
    status: String(doc.status) as DisputeStatus,
    makerAdminId: doc.makerAdminId ? String(doc.makerAdminId) : null,
    checkerAdminId: doc.checkerAdminId ? String(doc.checkerAdminId) : null,
    resolutionNotes: doc.resolutionNotes ? String(doc.resolutionNotes) : null,
    resolvedAt: doc.resolvedAt instanceof Date ? doc.resolvedAt.toISOString() : null,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : String(doc.updatedAt),
  };
}

export async function openBookingDispute(input: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
  reason: string;
  description: string;
  evidenceAssetIds?: string[];
}): Promise<DisputeRecord> {
  const reason = input.reason.trim();
  const description = input.description.trim();
  if (!reason || !description) {
    throw new AppProblemError({
      status: 400,
      code: 'DISPUTE_FIELDS_REQUIRED',
      title: 'Dispute Details Required',
      detail: 'Both reason and description are required to open a dispute.',
    });
  }

  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();
  let createdDoc: Record<string, unknown> | null = null;

  try {
    await session.withTransaction(async () => {
      const booking = await db
        .collection('pay_bookings')
        .findOne({ bookingId: input.bookingId }, { session });

      if (!booking) {
        throw new AppProblemError({
          status: 404,
          code: 'BOOKING_NOT_FOUND',
          title: 'Booking Not Found',
          detail: `Booking ${input.bookingId} does not exist.`,
        });
      }

      const isParticipant =
        (input.actorRole === 'BRAND' && String(booking.brandId) === input.actorId) ||
        (input.actorRole === 'CREATOR' && String(booking.creatorId) === input.actorId);
      if (!isParticipant) {
        throw new AppProblemError({
          status: 403,
          code: 'DISPUTE_FORBIDDEN',
          title: 'Forbidden',
          detail: 'Only the brand or creator on this booking can open a dispute.',
        });
      }

      const status = String(booking.status);
      if (!ELIGIBLE_DISPUTE_BOOKING_STATUSES.has(status)) {
        throw new AppProblemError({
          status: 409,
          code: 'BOOKING_NOT_DISPUTABLE',
          title: 'Booking Not Eligible For Dispute',
          detail: `Disputes can only be opened on funded or active bookings (current status: ${status}).`,
        });
      }

      const existingOpen = await db
        .collection('pay_disputes')
        .findOne(
          { bookingId: input.bookingId, status: { $in: ['OPEN', 'UNDER_REVIEW'] } },
          { session }
        );
      if (existingOpen) {
        throw new AppProblemError({
          status: 409,
          code: 'DISPUTE_ALREADY_OPEN',
          title: 'Dispute Already Open',
          detail: `An active dispute (${String(existingOpen.disputeId)}) already exists for this booking.`,
        });
      }

      const now = new Date();
      const disputeId = `dsp_${crypto.randomUUID()}`;
      const doc = {
        disputeId,
        bookingId: input.bookingId,
        brandId: String(booking.brandId),
        creatorId: String(booking.creatorId),
        openedByUserId: input.actorId,
        openedByRole: input.actorRole,
        reason: reason.slice(0, 200),
        description: description.slice(0, 2000),
        evidenceAssetIds: (input.evidenceAssetIds ?? []).slice(0, 10),
        status: 'OPEN' as DisputeStatus,
        makerAdminId: null,
        checkerAdminId: null,
        resolutionNotes: null,
        resolvedAt: null,
        createdAt: now,
        updatedAt: now,
      };

      await db.collection('pay_disputes').insertOne(doc, { session });

      await db.collection('pay_bookings').updateOne(
        { bookingId: input.bookingId },
        {
          $set: {
            isFrozen: true,
            freezeReason: `DISPUTE:${disputeId}`,
            activeDisputeId: disputeId,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { session }
      );

      await db.collection('pay_booking_events').insertOne(
        {
          eventId: `bev_${crypto.randomUUID()}`,
          bookingId: input.bookingId,
          eventType: 'DISPUTE_OPENED',
          actorId: input.actorId,
          actorRole: input.actorRole,
          fromStatus: status,
          toStatus: status,
          reason: `Dispute ${disputeId} opened: ${reason.slice(0, 120)}`,
          counterDeltaJson: null,
          createdAt: now,
        },
        { session }
      );

      await appendPaymentAuditEvent(
        {
          actorId: input.actorId,
          actorRole: input.actorRole,
          action: 'DISPUTE_OPENED',
          resourceType: 'DISPUTE',
          resourceId: disputeId,
          payload: {
            bookingId: input.bookingId,
            reason: reason.slice(0, 120),
          },
        },
        session
      );

      createdDoc = doc;
    });
  } finally {
    await session.endSession();
  }

  return docToDispute(createdDoc!);
}

export async function listDisputesForUser(input: {
  userId: string;
  role: 'BRAND' | 'CREATOR' | 'ADMIN';
}): Promise<DisputeRecord[]> {
  const db = await getPaymentsMongoDb();
  const filter: Record<string, unknown> =
    input.role === 'BRAND'
      ? { brandId: input.userId }
      : input.role === 'CREATOR'
        ? { creatorId: input.userId }
        : {};

  const docs = await db
    .collection('pay_disputes')
    .find(filter)
    .sort({ createdAt: -1 })
    .limit(50)
    .toArray();

  return docs.map((d) => docToDispute(d as Record<string, unknown>));
}

export async function resolveBookingDispute(input: {
  disputeId: string;
  makerAdminId: string;
  checkerAdminId: string;
  resolution: 'RELEASE' | 'REFUND' | 'PARTIAL_REFUND' | 'DISMISS';
  refundAmountPaise?: bigint;
  notes: string;
  gateway?: Parameters<typeof requestAndExecuteBookingRefund>[0]['gateway'];
  releaseAdapter?: Parameters<typeof releaseRouteHoldForBooking>[0]['releaseAdapter'];
}): Promise<{
  dispute: DisputeRecord;
  refundResult?: Awaited<ReturnType<typeof requestAndExecuteBookingRefund>>;
  releaseResult?: Awaited<ReturnType<typeof releaseRouteHoldForBooking>>;
}> {
  if (
    !input.makerAdminId?.trim() ||
    !input.checkerAdminId?.trim() ||
    input.makerAdminId.trim() === input.checkerAdminId.trim()
  ) {
    throw new AppProblemError({
      status: 409,
      code: 'MAKER_CHECKER_REQUIRED',
      title: 'Maker-Checker Approval Required',
      detail: 'Dispute resolution requires two distinct admins (checkerAdminId !== makerAdminId).',
    });
  }

  const db = await getPaymentsMongoDb();
  const disputeDoc = await db.collection('pay_disputes').findOne({ disputeId: input.disputeId });
  if (!disputeDoc) {
    throw new AppProblemError({
      status: 404,
      code: 'DISPUTE_NOT_FOUND',
      title: 'Dispute Not Found',
      detail: `Dispute ${input.disputeId} does not exist.`,
    });
  }

  if (disputeDoc.status !== 'OPEN' && disputeDoc.status !== 'UNDER_REVIEW') {
    throw new AppProblemError({
      status: 409,
      code: 'DISPUTE_ALREADY_RESOLVED',
      title: 'Dispute Already Resolved',
      detail: `Dispute ${input.disputeId} is already ${String(disputeDoc.status)}.`,
    });
  }

  const bookingId = String(disputeDoc.bookingId);
  let refundResult: Awaited<ReturnType<typeof requestAndExecuteBookingRefund>> | undefined;
  let releaseResult: Awaited<ReturnType<typeof releaseRouteHoldForBooking>> | undefined;

  if (input.resolution === 'REFUND' || input.resolution === 'PARTIAL_REFUND') {
    if (!input.gateway) {
      throw new AppProblemError({
        status: 500,
        code: 'REFUND_GATEWAY_REQUIRED',
        title: 'Gateway Required',
        detail: 'Payment gateway adapter is required to execute dispute refund.',
      });
    }
    refundResult = await requestAndExecuteBookingRefund({
      bookingId,
      actorId: input.makerAdminId,
      actorRole: 'ADMIN',
      approvedBy: input.checkerAdminId,
      amountPaiseOverride:
        input.resolution === 'PARTIAL_REFUND' ? input.refundAmountPaise : undefined,
      reason: `Dispute ${input.disputeId} resolution: ${input.notes}`,
      allowDuringDisputeResolution: true,
      gateway: input.gateway,
    });
  }

  const targetDisputeStatus: DisputeStatus =
    input.resolution === 'RELEASE'
      ? 'RESOLVED_RELEASE'
      : input.resolution === 'REFUND'
        ? 'RESOLVED_REFUND'
        : input.resolution === 'PARTIAL_REFUND'
          ? 'RESOLVED_PARTIAL_REFUND'
          : 'DISMISSED';

  const client = await getPaymentsMongoClient();
  const session = client.startSession();
  let updatedDispute: Record<string, unknown> | null = null;

  try {
    await session.withTransaction(async () => {
      const now = new Date();
      updatedDispute = (await db.collection('pay_disputes').findOneAndUpdate(
        { disputeId: input.disputeId, status: { $in: ['OPEN', 'UNDER_REVIEW'] } },
        {
          $set: {
            status: targetDisputeStatus,
            makerAdminId: input.makerAdminId,
            checkerAdminId: input.checkerAdminId,
            resolutionNotes: input.notes.slice(0, 1000),
            resolvedAt: now,
            updatedAt: now,
          },
        },
        { returnDocument: 'after', session }
      )) as Record<string, unknown> | null;

      await db.collection('pay_bookings').updateOne(
        { bookingId },
        {
          $set: {
            isFrozen: false,
            freezeReason: null,
            activeDisputeId: null,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { session }
      );

      await appendPaymentAuditEvent(
        {
          actorId: input.checkerAdminId,
          actorRole: 'ADMIN',
          action: 'DISPUTE_RESOLVED',
          resourceType: 'DISPUTE',
          resourceId: input.disputeId,
          payload: {
            bookingId,
            resolution: input.resolution,
            makerAdminId: input.makerAdminId,
            checkerAdminId: input.checkerAdminId,
          },
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }

  if (input.resolution === 'RELEASE' && input.releaseAdapter) {
    releaseResult = await releaseRouteHoldForBooking({
      bookingId,
      actorId: input.makerAdminId,
      actorRole: 'SYSTEM',
      releaseAdapter: input.releaseAdapter,
    });
  }

  return {
    dispute: docToDispute(updatedDispute ?? disputeDoc),
    refundResult,
    releaseResult,
  };
}
