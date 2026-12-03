import crypto from 'node:crypto';
import { Long } from 'mongodb';
import { getPaymentsMongoClient, getPaymentsMongoDb } from './client';
import { appendPaymentAuditEvent } from './audit';
import { enqueueOutboxEvent } from './outbox';
import { postLedgerEntry } from './ledger';
import { MongoQueueAdapter } from './queue-port';
import { assertValidBookingTransition, type BookingStatus } from './bookings';
import { AppProblemError } from '@adzunova/problem-details';

export const PAYMENT_ATTEMPT_STATUSES = [
  'CREATING_ORDER',
  'ORDER_CREATED',
  'VERIFICATION_PENDING',
  'CAPTURED',
  'FAILED',
  'CANCELLED',
  'EXPIRED',
  'RECONCILE_REQUIRED',
] as const;

export type PaymentAttemptStatus = (typeof PAYMENT_ATTEMPT_STATUSES)[number];

export interface PaymentAttemptRecord {
  attemptId: string;
  bookingId: string;
  agreementId: string;
  agreementVersion: number;
  brandId: string;
  creatorId: string;
  idempotencyKey: string;
  provider: string;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  amountPaise: string;
  currency: string;
  status: PaymentAttemptStatus;
  isActive: boolean;
  holdOrSettlementStatus: string;
  receiptNumber: string | null;
  lastError: string | null;
  capturedAt: string | null;
  expiresAt: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

function fromBsonInt64(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.trunc(val));
  if (val && typeof val === 'object' && 'toBigInt' in val && typeof (val as Long).toBigInt === 'function') {
    return (val as Long).toBigInt();
  }
  return BigInt(String(val ?? 0));
}

function docToAttempt(doc: Record<string, unknown>): PaymentAttemptRecord {
  return {
    attemptId: String(doc.attemptId),
    bookingId: String(doc.bookingId),
    agreementId: String(doc.agreementId),
    agreementVersion: Number(doc.agreementVersion ?? 1),
    brandId: String(doc.brandId),
    creatorId: String(doc.creatorId),
    idempotencyKey: String(doc.idempotencyKey),
    provider: String(doc.provider || 'RAZORPAY'),
    providerOrderId: doc.providerOrderId ? String(doc.providerOrderId) : null,
    providerPaymentId: doc.providerPaymentId ? String(doc.providerPaymentId) : null,
    amountPaise: fromBsonInt64(doc.amountPaise).toString(),
    currency: String(doc.currency || 'INR'),
    status: String(doc.status) as PaymentAttemptStatus,
    isActive: Boolean(doc.isActive),
    holdOrSettlementStatus: String(doc.holdOrSettlementStatus || 'NONE'),
    receiptNumber: doc.receiptNumber ? String(doc.receiptNumber) : null,
    lastError: doc.lastError ? String(doc.lastError) : null,
    capturedAt: doc.capturedAt ? new Date(doc.capturedAt as Date | string).toISOString() : null,
    expiresAt: new Date(doc.expiresAt as Date | string).toISOString(),
    version: Number(doc.version ?? 1),
    createdAt: new Date(doc.createdAt as Date | string).toISOString(),
    updatedAt: new Date(doc.updatedAt as Date | string).toISOString(),
  };
}

export function extractQuotePaise(quoteSnapshot: Record<string, unknown>): {
  totalBrandPayablePaise: bigint;
  brandFeePaise: bigint;
  gstPaise: bigint;
  escrowHeldPaise: bigint;
  creatorFeePaise: bigint;
  creatorNetPayoutPaise: bigint;
} {
  const paiseObj = quoteSnapshot.paise as Record<string, unknown> | undefined;
  const breakdown = (quoteSnapshot.breakdown as Record<string, unknown> | undefined) ?? quoteSnapshot;

  const toPaise = (paiseVal: unknown, inrVal: unknown): bigint => {
    if (paiseVal !== undefined && paiseVal !== null) {
      return BigInt(String(paiseVal));
    }
    const n = Number(inrVal ?? 0);
    return BigInt(Math.round(n * 100));
  };

  const totalBrandPayablePaise = toPaise(paiseObj?.totalBrandPayablePaise, breakdown.totalBrandPayable);
  const brandFeePaise = toPaise(paiseObj?.brandFeePaise, breakdown.brandFeeAmount);
  const gstPaise = toPaise(paiseObj?.gstPaise, breakdown.gstAmount);
  const escrowHeldPaise = totalBrandPayablePaise - brandFeePaise - gstPaise;
  const explicitCreatorFee = toPaise(paiseObj?.creatorFeePaise, breakdown.creatorFeeAmount);
  const explicitCreatorNet = toPaise(paiseObj?.creatorNetPayoutPaise, breakdown.creatorNetPayout);
  const creatorFeePaise =
    explicitCreatorFee > BigInt(0)
      ? explicitCreatorFee
      : explicitCreatorNet > BigInt(0) && escrowHeldPaise >= explicitCreatorNet
        ? escrowHeldPaise - explicitCreatorNet
        : BigInt(0);
  const creatorNetPayoutPaise =
    explicitCreatorNet > BigInt(0)
      ? explicitCreatorNet
      : escrowHeldPaise >= creatorFeePaise
        ? escrowHeldPaise - creatorFeePaise
        : BigInt(0);

  if (totalBrandPayablePaise <= BigInt(0) || escrowHeldPaise < BigInt(0)) {
    throw new AppProblemError({
      status: 422,
      code: 'INVALID_QUOTE_SNAPSHOT',
      title: 'Invalid Quote Snapshot',
      detail: 'Booking quote snapshot has invalid or non-positive payable amount.',
    });
  }

  return {
    totalBrandPayablePaise,
    brandFeePaise,
    gstPaise,
    escrowHeldPaise,
    creatorFeePaise,
    creatorNetPayoutPaise,
  };
}

export interface AgreementCheckoutReadiness {
  eligible: boolean;
  reason: string | null;
  agreementId: string | null;
  agreementVersion: number | null;
  provider: string | null;
}

export function evaluateAgreementCheckoutReadiness(
  agreement: Record<string, unknown> | null | undefined
): AgreementCheckoutReadiness {
  if (!agreement || !agreement.isActive) {
    return {
      eligible: false,
      reason: 'Both brand and creator must have verified signatures on the active agreement before payment.',
      agreementId: null,
      agreementVersion: null,
      provider: null,
    };
  }

  const agreementId = String(agreement.agreementId ?? '');
  const agreementVersion = Number(agreement.version ?? 1);
  const provider = agreement.provider ? String(agreement.provider) : null;

  if (
    String(agreement.status) !== 'SIGNED' ||
    !agreement.brandSignedAt ||
    !agreement.creatorSignedAt
  ) {
    return {
      eligible: false,
      reason: 'Both brand and creator must have verified signatures on the active agreement before payment.',
      agreementId,
      agreementVersion,
      provider,
    };
  }

  if (!agreement.pdfSha256) {
    return {
      eligible: false,
      reason: `Active agreement v${agreementVersion} is missing its original PDF SHA-256 hash.`,
      agreementId,
      agreementVersion,
      provider,
    };
  }

  const termsSnapshot = agreement.termsSnapshotJson
    ? (() => {
        try {
          return JSON.parse(String(agreement.termsSnapshotJson)) as Record<string, unknown>;
        } catch {
          return {};
        }
      })()
    : ((agreement.termsSnapshot as Record<string, unknown> | undefined) ?? {});

  const isFirstParty =
    provider === 'ADZUNOVA_FIRST_PARTY' || termsSnapshot.issuanceMode === 'FIRST_PARTY_TYPED';

  if (isFirstParty) {
    if (!agreement.brandSignerId || !agreement.creatorSignerId) {
      return {
        eligible: false,
        reason: 'First-party acceptance records are incomplete on the active agreement.',
        agreementId,
        agreementVersion,
        provider,
      };
    }
    if (!agreement.signedPdfObjectKey || !agreement.signedPdfSha256) {
      return {
        eligible: false,
        reason: `First-party signed PDF is not finalized yet for agreement v${agreementVersion}.`,
        agreementId,
        agreementVersion,
        provider,
      };
    }
  }

  return {
    eligible: true,
    reason: null,
    agreementId,
    agreementVersion,
    provider,
  };
}

export async function beginOrReusePaymentAttempt(input: {
  bookingId: string;
  brandId: string;
  idempotencyKey?: string;
}): Promise<{ attempt: PaymentAttemptRecord; reused: boolean }> {
  const db = await getPaymentsMongoDb();
  const booking = await db.collection('pay_bookings').findOne({ bookingId: input.bookingId });
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${input.bookingId} does not exist`,
    });
  }

  if (String(booking.brandId) !== input.brandId) {
    throw new AppProblemError({
      status: 403,
      code: 'BOOKING_FORBIDDEN',
      title: 'Forbidden',
      detail: 'Only the authorized brand on this booking can initiate checkout.',
    });
  }

  const bookingStatus = String(booking.status) as BookingStatus;
  if (bookingStatus !== 'SIGNED' && bookingStatus !== 'PAYMENT_PENDING') {
    throw new AppProblemError({
      status: 409,
      code: 'BOOKING_NOT_PAYABLE',
      title: 'Booking Not Ready For Payment',
      detail: `Booking must be SIGNED before checkout (current status: ${bookingStatus}).`,
    });
  }

  const agreement = await db
    .collection('pay_agreements')
    .findOne({ bookingId: input.bookingId, isActive: true });

  const readiness = evaluateAgreementCheckoutReadiness(agreement as Record<string, unknown> | null);
  if (!readiness.eligible || !agreement) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_NOT_SIGNED',
      title: 'Agreement Signatures Required',
      detail:
        readiness.reason ||
        'Both brand and creator must have verified signatures on the active agreement before payment.',
    });
  }

  const existingActive = await db
    .collection('pay_payment_attempts')
    .findOne({ bookingId: input.bookingId, isActive: true });

  if (existingActive) {
    return { attempt: docToAttempt(existingActive as Record<string, unknown>), reused: true };
  }

  const quoteSnapshot = booking.quoteSnapshotJson
    ? (JSON.parse(String(booking.quoteSnapshotJson)) as Record<string, unknown>)
    : {};
  const { totalBrandPayablePaise } = extractQuotePaise(quoteSnapshot);

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 48 * 60 * 60 * 1000);
  const attemptId = `att_${crypto.randomUUID()}`;
  const idempotencyKey =
    input.idempotencyKey?.trim() || `chk:${input.bookingId}:agr_v${agreement.version}:${crypto.randomUUID()}`;

  const doc = {
    attemptId,
    bookingId: input.bookingId,
    agreementId: String(agreement.agreementId),
    agreementVersion: Number(agreement.version ?? 1),
    brandId: String(booking.brandId),
    creatorId: String(booking.creatorId),
    idempotencyKey,
    provider: 'RAZORPAY',
    providerOrderId: null,
    providerPaymentId: null,
    amountPaise: Long.fromBigInt(totalBrandPayablePaise),
    currency: 'INR',
    status: 'CREATING_ORDER',
    isActive: true,
    holdOrSettlementStatus: 'NONE',
    receiptNumber: null,
    lastError: null,
    capturedAt: null,
    expiresAt,
    version: 1,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db.collection('pay_payment_attempts').insertOne(doc);
    return { attempt: docToAttempt(doc), reused: false };
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === 11000) {
      const winner = await db
        .collection('pay_payment_attempts')
        .findOne({ bookingId: input.bookingId, isActive: true });
      if (winner) {
        return { attempt: docToAttempt(winner as Record<string, unknown>), reused: true };
      }
    }
    throw err;
  }
}

export async function getPaymentAttemptById(attemptId: string): Promise<PaymentAttemptRecord | null> {
  const db = await getPaymentsMongoDb();
  const doc = await db.collection('pay_payment_attempts').findOne({ attemptId });
  return doc ? docToAttempt(doc as Record<string, unknown>) : null;
}

export async function claimOrderCreationLock(input: {
  attemptId: string;
  leaseOwner: string;
  ttlMs?: number;
}): Promise<boolean> {
  const db = await getPaymentsMongoDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + (input.ttlMs ?? 15_000));
  const res = await db.collection('pay_payment_attempts').findOneAndUpdate(
    {
      attemptId: input.attemptId,
      status: 'CREATING_ORDER',
      providerOrderId: null,
      $or: [
        { orderCreationLockExpiresAt: { $exists: false } },
        { orderCreationLockExpiresAt: null },
        { orderCreationLockExpiresAt: { $lte: now } },
      ],
    },
    {
      $set: {
        orderCreationLockOwner: input.leaseOwner,
        orderCreationLockExpiresAt: expiresAt,
        updatedAt: now,
      },
    },
    { returnDocument: 'after' }
  );
  return Boolean(res && res.orderCreationLockOwner === input.leaseOwner);
}

export async function attachProviderOrderToAttempt(input: {
  attemptId: string;
  bookingId: string;
  providerOrderId: string;
  actorId: string;
}): Promise<PaymentAttemptRecord> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const session = client.startSession();
  let updatedDoc: Record<string, unknown> | null = null;

  try {
    await session.withTransaction(async () => {
      const now = new Date();
      const res = await db.collection('pay_payment_attempts').findOneAndUpdate(
        { attemptId: input.attemptId, status: 'CREATING_ORDER' },
        {
          $set: {
            providerOrderId: input.providerOrderId,
            status: 'ORDER_CREATED',
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { returnDocument: 'after', session }
      );

      if (!res) {
        const existing = await db
          .collection('pay_payment_attempts')
          .findOne({ attemptId: input.attemptId }, { session });
        updatedDoc = existing as Record<string, unknown>;
        return;
      }

      updatedDoc = res as Record<string, unknown>;

      const booking = await db
        .collection('pay_bookings')
        .findOne({ bookingId: input.bookingId }, { session });
      if (booking && booking.status === 'SIGNED') {
        assertValidBookingTransition('SIGNED', 'PAYMENT_PENDING');
        await db.collection('pay_bookings').updateOne(
          { bookingId: input.bookingId, version: Number(booking.version ?? 1) },
          { $set: { status: 'PAYMENT_PENDING', updatedAt: now }, $inc: { version: 1 } },
          { session }
        );
        await db.collection('pay_booking_events').insertOne(
          {
            eventId: `bev_${crypto.randomUUID()}`,
            bookingId: input.bookingId,
            eventType: 'PAYMENT_PENDING',
            actorId: input.actorId,
            actorRole: 'BRAND',
            fromStatus: 'SIGNED',
            toStatus: 'PAYMENT_PENDING',
            reason: `Razorpay order ${input.providerOrderId} created`,
            counterDeltaJson: null,
            createdAt: now,
          },
          { session }
        );
      }

      await appendPaymentAuditEvent(
        {
          actorId: input.actorId,
          actorRole: 'BRAND',
          action: 'PAYMENT_ORDER_CREATED',
          resourceType: 'PAYMENT_ATTEMPT',
          resourceId: input.attemptId,
          payload: {
            bookingId: input.bookingId,
            providerOrderId: input.providerOrderId,
          },
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }

  return docToAttempt(updatedDoc!);
}

export async function markAttemptVerificationPending(input: {
  bookingId: string;
  brandId: string;
  providerOrderId: string;
  providerPaymentId: string;
}): Promise<PaymentAttemptRecord> {
  const db = await getPaymentsMongoDb();
  const attempt = await db.collection('pay_payment_attempts').findOne({
    bookingId: input.bookingId,
    brandId: input.brandId,
    providerOrderId: input.providerOrderId,
  });

  if (!attempt) {
    throw new AppProblemError({
      status: 404,
      code: 'PAYMENT_ATTEMPT_NOT_FOUND',
      title: 'Payment Attempt Not Found',
      detail: 'No matching payment order found for this booking.',
    });
  }

  if (attempt.status === 'CAPTURED') {
    return docToAttempt(attempt as Record<string, unknown>);
  }

  const res = await db.collection('pay_payment_attempts').findOneAndUpdate(
    {
      attemptId: attempt.attemptId,
      status: { $in: ['ORDER_CREATED', 'VERIFICATION_PENDING'] },
    },
    {
      $set: {
        status: 'VERIFICATION_PENDING',
        providerPaymentId: input.providerPaymentId,
        updatedAt: new Date(),
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  );

  return docToAttempt((res ?? attempt) as Record<string, unknown>);
}

export async function cancelOrFailPaymentAttempt(input: {
  bookingId: string;
  brandId: string;
  attemptId?: string;
  status: 'CANCELLED' | 'FAILED';
  reason: string;
}): Promise<PaymentAttemptRecord | null> {
  const db = await getPaymentsMongoDb();
  const filter: Record<string, unknown> = {
    bookingId: input.bookingId,
    brandId: input.brandId,
    isActive: true,
    status: { $in: ['CREATING_ORDER', 'ORDER_CREATED', 'VERIFICATION_PENDING'] },
  };
  if (input.attemptId) filter.attemptId = input.attemptId;

  const res = await db.collection('pay_payment_attempts').findOneAndUpdate(
    filter,
    {
      $set: {
        status: input.status,
        isActive: false,
        lastError: input.reason,
        updatedAt: new Date(),
      },
      $inc: { version: 1 },
    },
    { returnDocument: 'after' }
  );

  return res ? docToAttempt(res as Record<string, unknown>) : null;
}

export async function processVerifiedPaymentWebhook(input: {
  eventId: string;
  eventType: string;
  orderId: string;
  paymentId: string;
  amountPaise: bigint;
  currency: string;
  providerStatus: string;
  payloadHash: string;
  routeHoldVerified?: boolean;
  actorId?: string;
}): Promise<{
  outcome: 'FUNDS_SECURED' | 'CAPTURED_HOLD_PENDING' | 'DUPLICATE' | 'RECONCILIATION_REQUIRED' | 'IGNORED';
  bookingId?: string;
  receiptNumber?: string;
  detail: string;
}> {
  const db = await getPaymentsMongoDb();
  const now = new Date();
  const businessOpId = `payment_capture:${input.orderId}:${input.paymentId}`;

  // 1. Deduplicate webhook event by eventId
  const existingEvent = await db.collection('pay_webhook_events').findOne({ eventId: input.eventId });
  if (existingEvent && existingEvent.status === 'PROCESSED') {
    return {
      outcome: 'DUPLICATE',
      detail: `Webhook event ${input.eventId} already processed.`,
    };
  }

  if (!existingEvent) {
    try {
      await db.collection('pay_webhook_events').insertOne({
        eventId: input.eventId,
        provider: 'RAZORPAY',
        eventType: input.eventType,
        orderId: input.orderId,
        paymentId: input.paymentId,
        amountPaise: Long.fromBigInt(input.amountPaise),
        currency: input.currency,
        payloadHash: input.payloadHash,
        status: 'RECEIVED',
        businessOpId,
        errorDetail: null,
        processedAt: null,
        createdAt: now,
      });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        return { outcome: 'DUPLICATE', detail: `Webhook event ${input.eventId} already recorded.` };
      }
      throw err;
    }
  }

  const attempt = await db
    .collection('pay_payment_attempts')
    .findOne({ providerOrderId: input.orderId });

  if (!attempt) {
    await db.collection('pay_reconciliation_items').insertOne({
      reconId: `rec_${crypto.randomUUID()}`,
      bookingId: null,
      attemptId: null,
      orderId: input.orderId,
      paymentId: input.paymentId,
      kind: 'MISSING_ATTEMPT',
      severity: 'CRITICAL',
      status: 'OPEN',
      expectedAmountPaise: null,
      actualAmountPaise: Long.fromBigInt(input.amountPaise),
      detail: `Verified webhook for unknown order ${input.orderId}`,
      createdAt: now,
      resolvedAt: null,
    });
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'RECONCILIATION_REQUIRED', errorDetail: 'Unknown orderId', processedAt: now } }
    );
    return { outcome: 'RECONCILIATION_REQUIRED', detail: 'Unknown providerOrderId' };
  }

  const bookingId = String(attempt.bookingId);
  const booking = await db.collection('pay_bookings').findOne({ bookingId });
  if (!booking) {
    return { outcome: 'RECONCILIATION_REQUIRED', bookingId, detail: 'Booking missing for attempt' };
  }

  const bookingStatus = String(booking.status) as BookingStatus;

  // 2. Late payment after expiry/cancellation/rejection -> reconciliation, NEVER reopen booking
  if (bookingStatus === 'EXPIRED' || bookingStatus === 'CANCELLED' || bookingStatus === 'REJECTED') {
    await db.collection('pay_reconciliation_items').insertOne({
      reconId: `rec_${crypto.randomUUID()}`,
      bookingId,
      attemptId: String(attempt.attemptId),
      orderId: input.orderId,
      paymentId: input.paymentId,
      kind: 'LATE_PAYMENT',
      severity: 'CRITICAL',
      status: 'OPEN',
      expectedAmountPaise: attempt.amountPaise,
      actualAmountPaise: Long.fromBigInt(input.amountPaise),
      detail: `Late payment captured for ${bookingStatus} booking ${bookingId}. Manual refund/resolution required.`,
      createdAt: now,
      resolvedAt: null,
    });
    await db.collection('pay_payment_attempts').updateOne(
      { attemptId: attempt.attemptId },
      {
        $set: {
          status: 'RECONCILE_REQUIRED',
          isActive: false,
          providerPaymentId: input.paymentId,
          lastError: `Late payment received after booking ${bookingStatus}`,
          updatedAt: now,
        },
      }
    );
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'RECONCILIATION_REQUIRED', errorDetail: 'Late payment', processedAt: now } }
    );
    return {
      outcome: 'RECONCILIATION_REQUIRED',
      bookingId,
      detail: `Late payment recorded in reconciliation for ${bookingStatus} booking.`,
    };
  }

  // 3. Amount and currency reconciliation
  const expectedPaise = fromBsonInt64(attempt.amountPaise);
  const expectedCurrency = String(attempt.currency || 'INR');
  if (input.amountPaise !== expectedPaise || input.currency !== expectedCurrency) {
    const kind = input.amountPaise !== expectedPaise ? 'AMOUNT_MISMATCH' : 'CURRENCY_MISMATCH';
    await db.collection('pay_reconciliation_items').insertOne({
      reconId: `rec_${crypto.randomUUID()}`,
      bookingId,
      attemptId: String(attempt.attemptId),
      orderId: input.orderId,
      paymentId: input.paymentId,
      kind,
      severity: 'CRITICAL',
      status: 'OPEN',
      expectedAmountPaise: attempt.amountPaise,
      actualAmountPaise: Long.fromBigInt(input.amountPaise),
      detail: `${kind}: expected ${expectedPaise.toString()} ${expectedCurrency}, got ${input.amountPaise.toString()} ${input.currency}`,
      createdAt: now,
      resolvedAt: null,
    });
    await db.collection('pay_payment_attempts').updateOne(
      { attemptId: attempt.attemptId },
      { $set: { status: 'RECONCILE_REQUIRED', isActive: false, updatedAt: now } }
    );
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'RECONCILIATION_REQUIRED', errorDetail: kind, processedAt: now } }
    );
    return { outcome: 'RECONCILIATION_REQUIRED', bookingId, detail: `${kind} flagged` };
  }

  // 4. Double-entry ledger posting using unique businessOpId so payment.captured + order.paid never double-post
  const quoteSnapshot = booking.quoteSnapshotJson
    ? (JSON.parse(String(booking.quoteSnapshotJson)) as Record<string, unknown>)
    : {};
  const { totalBrandPayablePaise, brandFeePaise, gstPaise, escrowHeldPaise } =
    extractQuotePaise(quoteSnapshot);

  const routeHoldVerified = input.routeHoldVerified === true;
  const holdStatus = routeHoldVerified ? 'ROUTE_HELD' : 'CAPTURED_NO_ROUTE';

  await postLedgerEntry({
    idempotencyKey: businessOpId,
    bookingId,
    eventType: routeHoldVerified ? 'PAYMENT_CAPTURED' : 'PAYMENT_CAPTURED_HOLD_PENDING',
    actorId: input.actorId ?? 'webhook:razorpay',
    actorRole: 'SYSTEM',
    reason: routeHoldVerified
      ? `Razorpay payment ${input.paymentId} captured & Route hold verified for order ${input.orderId}`
      : `Razorpay payment ${input.paymentId} captured (hold pending; Route unverified) for order ${input.orderId}`,
    lines: [
      {
        accountCode: 'BRAND_PAYMENT_CLEARING',
        ownerType: 'BRAND',
        ownerId: String(booking.brandId),
        currency: expectedCurrency,
        direction: 'DEBIT',
        amountPaise: totalBrandPayablePaise,
      },
      {
        accountCode: 'ESCROW_HELD',
        ownerType: 'PLATFORM',
        ownerId: 'adzunova',
        currency: expectedCurrency,
        direction: 'CREDIT',
        amountPaise: escrowHeldPaise,
      },
      ...(brandFeePaise > BigInt(0)
        ? [
            {
              accountCode: 'PLATFORM_REVENUE' as const,
              ownerType: 'PLATFORM' as const,
              ownerId: 'adzunova',
              currency: expectedCurrency,
              direction: 'CREDIT' as const,
              amountPaise: brandFeePaise,
            },
          ]
        : []),
      ...(gstPaise > BigInt(0)
        ? [
            {
              accountCode: 'GST_PAYABLE' as const,
              ownerType: 'PLATFORM' as const,
              ownerId: 'adzunova',
              currency: expectedCurrency,
              direction: 'CREDIT' as const,
              amountPaise: gstPaise,
            },
          ]
        : []),
    ],
  });

  // 5. Crash-recoverable state transition:
  //    Only advance to FUNDS_SECURED when Route hold is verified; otherwise persist capture, keep PAYMENT_PENDING, and block creator work.
  const receiptNumber = `RCPT-${bookingId.slice(-8).toUpperCase()}-V${attempt.agreementVersion ?? 1}`;
  const client = await getPaymentsMongoClient();
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      await db.collection('pay_payment_attempts').updateOne(
        { attemptId: attempt.attemptId },
        {
          $set: {
            status: 'CAPTURED',
            isActive: false,
            providerPaymentId: input.paymentId,
            holdOrSettlementStatus: holdStatus,
            receiptNumber,
            capturedAt: attempt.capturedAt ?? now,
            updatedAt: now,
          },
        },
        { session }
      );

      const latestBooking = await db
        .collection('pay_bookings')
        .findOne({ bookingId }, { session });

      if (routeHoldVerified) {
        if (latestBooking && latestBooking.status !== 'FUNDS_SECURED') {
          const fromStatus = String(latestBooking.status) as BookingStatus;
          assertValidBookingTransition(fromStatus, 'FUNDS_SECURED');
          await db.collection('pay_bookings').updateOne(
            { bookingId, version: Number(latestBooking.version ?? 1) },
            { $set: { status: 'FUNDS_SECURED', isOpen: false, updatedAt: now }, $inc: { version: 1 } },
            { session }
          );

          await db.collection('pay_booking_events').insertOne(
            {
              eventId: `bev_${crypto.randomUUID()}`,
              bookingId,
              eventType: 'FUNDS_SECURED',
              actorId: input.actorId ?? 'webhook:razorpay',
              actorRole: 'SYSTEM',
              fromStatus,
              toStatus: 'FUNDS_SECURED',
              reason: `Payment ${input.paymentId} verified & Route hold confirmed (Receipt ${receiptNumber})`,
              counterDeltaJson: null,
              createdAt: now,
            },
            { session }
          );

          await db.collection('pay_notifications').updateOne(
            { notifId: `ntf_${businessOpId}_brand` },
            {
              $setOnInsert: {
                notifId: `ntf_${businessOpId}_brand`,
                userId: String(booking.brandId),
                role: 'BRAND',
                type: 'BOOKING_FUNDS_SECURED',
                title: 'Payment Verified',
                message: `Payment received for "${booking.itemTitle}" (Receipt ${receiptNumber}).`,
                bookingId,
                readAt: null,
                createdAt: now,
              },
            },
            { upsert: true, session }
          );
          await db.collection('pay_notifications').updateOne(
            { notifId: `ntf_${businessOpId}_creator` },
            {
              $setOnInsert: {
                notifId: `ntf_${businessOpId}_creator`,
                userId: String(booking.creatorId),
                role: 'CREATOR',
                type: 'BOOKING_FUNDS_SECURED',
                title: 'Payment Received — Work Can Start',
                message: `Payment received for "${booking.itemTitle}"; work can start.`,
                bookingId,
                readAt: null,
                createdAt: now,
              },
            },
            { upsert: true, session }
          );

          await enqueueOutboxEvent(
            {
              eventType: 'BOOKING_FUNDS_SECURED',
              aggregateType: 'BOOKING',
              aggregateId: bookingId,
              payload: {
                bookingId,
                orderId: input.orderId,
                paymentId: input.paymentId,
                receiptNumber,
                amountPaise: totalBrandPayablePaise.toString(),
              },
            },
            session
          );

          await appendPaymentAuditEvent(
            {
              actorId: input.actorId ?? 'webhook:razorpay',
              actorRole: 'SYSTEM',
              action: 'BOOKING_FUNDS_SECURED',
              resourceType: 'BOOKING',
              resourceId: bookingId,
              payload: {
                orderId: input.orderId,
                paymentId: input.paymentId,
                businessOpId,
                receiptNumber,
              },
            },
            session
          );
        }
      } else {
        // Hold unverified: ensure booking moves out of SIGNED into PAYMENT_PENDING (never FUNDS_SECURED)
        if (latestBooking && latestBooking.status === 'SIGNED') {
          assertValidBookingTransition('SIGNED', 'PAYMENT_PENDING');
          await db.collection('pay_bookings').updateOne(
            { bookingId, version: Number(latestBooking.version ?? 1) },
            { $set: { status: 'PAYMENT_PENDING', updatedAt: now }, $inc: { version: 1 } },
            { session }
          );
        }

        await db.collection('pay_booking_events').insertOne(
          {
            eventId: `bev_${crypto.randomUUID()}`,
            bookingId,
            eventType: 'PAYMENT_CAPTURED_HOLD_PENDING',
            actorId: input.actorId ?? 'webhook:razorpay',
            actorRole: 'SYSTEM',
            fromStatus: latestBooking ? String(latestBooking.status) : 'PAYMENT_PENDING',
            toStatus: 'PAYMENT_PENDING',
            reason: `Payment ${input.paymentId} captured; funds protection is pending (Route unverified).`,
            counterDeltaJson: null,
            createdAt: now,
          },
          { session }
        );

        await db.collection('pay_reconciliation_items').updateOne(
          { attemptId: String(attempt.attemptId), kind: 'ROUTE_HOLD_UNAVAILABLE' },
          {
            $setOnInsert: {
              reconId: `rec_${crypto.randomUUID()}`,
              bookingId,
              attemptId: String(attempt.attemptId),
              orderId: input.orderId,
              paymentId: input.paymentId,
              kind: 'ROUTE_HOLD_UNAVAILABLE',
              severity: 'WARN',
              status: 'OPEN',
              expectedAmountPaise: attempt.amountPaise,
              actualAmountPaise: Long.fromBigInt(input.amountPaise),
              detail: 'Payment captured without verified Route hold; booking remains in PAYMENT_PENDING.',
              createdAt: now,
              resolvedAt: null,
            },
          },
          { upsert: true, session }
        );

        await db.collection('pay_notifications').updateOne(
          { notifId: `ntf_${businessOpId}_brand` },
          {
            $setOnInsert: {
              notifId: `ntf_${businessOpId}_brand`,
              userId: String(booking.brandId),
              role: 'BRAND',
              type: 'BOOKING_PAYMENT_CAPTURED_HOLD_PENDING',
              title: 'Payment Received — Hold Pending',
              message: `Payment received for "${booking.itemTitle}" (Receipt ${receiptNumber}). Funds protection is pending.`,
              bookingId,
              readAt: null,
              createdAt: now,
            },
          },
          { upsert: true, session }
        );
        await db.collection('pay_notifications').updateOne(
          { notifId: `ntf_${businessOpId}_creator` },
          {
            $setOnInsert: {
              notifId: `ntf_${businessOpId}_creator`,
              userId: String(booking.creatorId),
              role: 'CREATOR',
              type: 'BOOKING_PAYMENT_CAPTURED_HOLD_PENDING',
              title: 'Payment Received — Funds Protection Pending',
              message: `Payment received for "${booking.itemTitle}". Funds protection is pending before work unlocks.`,
              bookingId,
              readAt: null,
              createdAt: now,
            },
          },
          { upsert: true, session }
        );

        await enqueueOutboxEvent(
          {
            eventType: 'PAYMENT_CAPTURED_HOLD_PENDING',
            aggregateType: 'BOOKING',
            aggregateId: bookingId,
            payload: {
              bookingId,
              orderId: input.orderId,
              paymentId: input.paymentId,
              receiptNumber,
              amountPaise: totalBrandPayablePaise.toString(),
            },
          },
          session
        );

        await appendPaymentAuditEvent(
          {
            actorId: input.actorId ?? 'webhook:razorpay',
            actorRole: 'SYSTEM',
            action: 'PAYMENT_CAPTURED_HOLD_PENDING',
            resourceType: 'BOOKING',
            resourceId: bookingId,
            payload: {
              orderId: input.orderId,
              paymentId: input.paymentId,
              businessOpId,
              receiptNumber,
              holdStatus,
            },
          },
          session
        );
      }

      await db.collection('pay_webhook_events').updateOne(
        { eventId: input.eventId },
        { $set: { status: 'PROCESSED', processedAt: now } },
        { session }
      );
    });
  } finally {
    await session.endSession();
  }

  return routeHoldVerified
    ? {
        outcome: 'FUNDS_SECURED',
        bookingId,
        receiptNumber,
        detail: 'Payment verified, Route hold confirmed, ledger posted, and booking moved to FUNDS_SECURED.',
      }
    : {
        outcome: 'CAPTURED_HOLD_PENDING',
        bookingId,
        receiptNumber,
        detail: 'Payment received. Funds protection is pending (Route hold unverified; creator work remains blocked).',
      };
}

export async function recordFailedPaymentWebhook(input: {
  eventId: string;
  eventType: string;
  orderId: string;
  paymentId: string;
  reason: string;
  payloadHash: string;
}): Promise<{ outcome: 'FAILED_RECORDED' | 'DUPLICATE' | 'IGNORED'; bookingId?: string; detail: string }> {
  const db = await getPaymentsMongoDb();
  const now = new Date();

  const existingEvent = await db.collection('pay_webhook_events').findOne({ eventId: input.eventId });
  if (existingEvent && existingEvent.status === 'PROCESSED') {
    return { outcome: 'DUPLICATE', detail: `Webhook event ${input.eventId} already processed.` };
  }

  if (!existingEvent) {
    try {
      await db.collection('pay_webhook_events').insertOne({
        eventId: input.eventId,
        provider: 'RAZORPAY',
        eventType: input.eventType,
        orderId: input.orderId,
        paymentId: input.paymentId,
        amountPaise: Long.fromBigInt(BigInt(0)),
        currency: 'INR',
        payloadHash: input.payloadHash,
        status: 'RECEIVED',
        businessOpId: `payment_failed:${input.orderId}:${input.paymentId}`,
        errorDetail: input.reason.slice(0, 240),
        processedAt: null,
        createdAt: now,
      });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        return { outcome: 'DUPLICATE', detail: `Webhook event ${input.eventId} already recorded.` };
      }
      throw err;
    }
  }

  const attempt = await db.collection('pay_payment_attempts').findOne({ providerOrderId: input.orderId });
  if (!attempt) {
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'PROCESSED', processedAt: now } }
    );
    return { outcome: 'IGNORED', detail: `No attempt found for failed order ${input.orderId}` };
  }

  const bookingId = String(attempt.bookingId);
  if (
    attempt.status === 'CREATING_ORDER' ||
    attempt.status === 'ORDER_CREATED' ||
    attempt.status === 'VERIFICATION_PENDING'
  ) {
    await db.collection('pay_payment_attempts').updateOne(
      { attemptId: attempt.attemptId },
      {
        $set: {
          status: 'FAILED',
          isActive: false,
          providerPaymentId: input.paymentId || attempt.providerPaymentId || null,
          lastError: input.reason.slice(0, 240),
          updatedAt: now,
        },
      }
    );
  }

  await db.collection('pay_webhook_events').updateOne(
    { eventId: input.eventId },
    { $set: { status: 'PROCESSED', processedAt: now } }
  );

  return {
    outcome: 'FAILED_RECORDED',
    bookingId,
    detail: `Recorded failed payment ${input.paymentId} for order ${input.orderId}.`,
  };
}

export async function getBookingPaymentSummary(params: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
}): Promise<{
  bookingStatus: BookingStatus;
  latestAttempt: PaymentAttemptRecord | null;
  receiptNumber: string | null;
  taxInvoiceStatus: 'NOT_CONFIGURED';
  holdNote: string;
  holdOrSettlementStatus: string;
  routeTransferStatus?: string | null;
  settlementStatus?: string | null;
  refundStatus?: string | null;
  refundedPaise?: string;
  pendingTimerDecision?: string | null;
  roleAmountPaise: string;
  escrowHeldPaise: string;
  creatorFeePaise: string;
  brandTotalPaise: string;
  currency: string;
  agreementReadiness: AgreementCheckoutReadiness;
}> {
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
      detail: 'You are not authorized to view payment status for this booking.',
    });
  }

  const latest = await db
    .collection('pay_payment_attempts')
    .find({ bookingId: params.bookingId })
    .sort({ createdAt: -1 })
    .limit(1)
    .toArray();

  const attempt = latest.length > 0 ? docToAttempt(latest[0] as Record<string, unknown>) : null;
  const quoteSnapshot = booking.quoteSnapshotJson
    ? (JSON.parse(String(booking.quoteSnapshotJson)) as Record<string, unknown>)
    : {};
  const {
    totalBrandPayablePaise,
    escrowHeldPaise,
    creatorFeePaise,
    creatorNetPayoutPaise,
  } = extractQuotePaise(quoteSnapshot);
  const roleAmountPaise =
    params.actorRole === 'BRAND'
      ? totalBrandPayablePaise.toString()
      : creatorNetPayoutPaise.toString();

  const routeTransfer = await db
    .collection('pay_route_transfers')
    .findOne({ bookingId: params.bookingId }, { sort: { createdAt: -1 } });
  const latestRefund = await db
    .collection('pay_refunds')
    .findOne({ bookingId: params.bookingId }, { sort: { createdAt: -1 } });
  const confirmedRefunds = await db
    .collection('pay_refunds')
    .find({ bookingId: params.bookingId, status: 'CONFIRMED' })
    .toArray();
  const activeAgreement = await db
    .collection('pay_agreements')
    .findOne({ bookingId: params.bookingId, isActive: true });
  const agreementReadiness = evaluateAgreementCheckoutReadiness(
    activeAgreement as Record<string, unknown> | null
  );
  const refundedPaise = confirmedRefunds.reduce(
    (sum, r) => sum + fromBsonInt64(r.amountPaise),
    BigInt(0)
  );

  return {
    bookingStatus: String(booking.status) as BookingStatus,
    latestAttempt: attempt,
    receiptNumber: attempt?.receiptNumber ?? null,
    taxInvoiceStatus: 'NOT_CONFIGURED',
    holdOrSettlementStatus: attempt?.holdOrSettlementStatus ?? 'NONE',
    routeTransferStatus: routeTransfer ? String(routeTransfer.releaseStatus ?? routeTransfer.status ?? null) : null,
    settlementStatus: routeTransfer ? String(routeTransfer.settlementStatus ?? 'PENDING') : null,
    refundStatus: latestRefund ? String(latestRefund.status) : null,
    refundedPaise: refundedPaise.toString(),
    pendingTimerDecision: booking.pendingTimerDecision ? String(booking.pendingTimerDecision) : null,
    roleAmountPaise,
    escrowHeldPaise: escrowHeldPaise.toString(),
    creatorFeePaise: creatorFeePaise.toString(),
    brandTotalPaise: totalBrandPayablePaise.toString(),
    currency: attempt?.currency ?? 'INR',
    agreementReadiness,
    holdNote:
      String(booking.status) === 'FUNDS_SECURED'
        ? 'Payment received; work can start.'
        : attempt?.holdOrSettlementStatus === 'CAPTURED_NO_ROUTE'
          ? 'Payment received. Funds protection is pending (Route unavailable; transfer/payout blocked).'
          : 'Pending payment verification.',
  };
}

export async function runPaymentReconciliation(staleThresholdMinutes = 30): Promise<{
  missingLedgerCount: number;
  staleAttemptCount: number;
  routeUnavailableCount: number;
  recoveredTimersCount: number;
  openReconItemsCount: number;
}> {
  const db = await getPaymentsMongoDb();
  const now = new Date();
  const staleCutoff = new Date(now.getTime() - staleThresholdMinutes * 60 * 1000);

  const capturedAttempts = await db
    .collection('pay_payment_attempts')
    .find({ status: 'CAPTURED' })
    .toArray();

  let missingLedgerCount = 0;
  let routeUnavailableCount = 0;

  for (const att of capturedAttempts) {
    const opId = `payment_capture:${att.providerOrderId}:${att.providerPaymentId}`;
    const ledgerEntry = await db
      .collection('pay_ledger_entries')
      .findOne({ idempotencyKey: opId });
    if (!ledgerEntry) {
      missingLedgerCount++;
      await db.collection('pay_reconciliation_items').updateOne(
        { attemptId: String(att.attemptId), kind: 'MISSING_LEDGER' },
        {
          $setOnInsert: {
            reconId: `rec_${crypto.randomUUID()}`,
            bookingId: String(att.bookingId),
            attemptId: String(att.attemptId),
            orderId: att.providerOrderId ? String(att.providerOrderId) : null,
            paymentId: att.providerPaymentId ? String(att.providerPaymentId) : null,
            kind: 'MISSING_LEDGER',
            severity: 'CRITICAL',
            status: 'OPEN',
            expectedAmountPaise: att.amountPaise,
            actualAmountPaise: null,
            detail: `Captured attempt ${att.attemptId} has no ledger entry (${opId})`,
            createdAt: now,
            resolvedAt: null,
          },
        },
        { upsert: true }
      );
    }
    if (att.holdOrSettlementStatus === 'CAPTURED_NO_ROUTE') {
      routeUnavailableCount++;
    }
  }

  const staleAttempts = await db
    .collection('pay_payment_attempts')
    .find({
      isActive: true,
      status: { $in: ['CREATING_ORDER', 'ORDER_CREATED'] },
      createdAt: { $lte: staleCutoff },
    })
    .toArray();

  for (const att of staleAttempts) {
    await db.collection('pay_reconciliation_items').updateOne(
      { attemptId: String(att.attemptId), kind: 'STALE_ATTEMPT' },
      {
        $setOnInsert: {
          reconId: `rec_${crypto.randomUUID()}`,
          bookingId: String(att.bookingId),
          attemptId: String(att.attemptId),
          orderId: att.providerOrderId ? String(att.providerOrderId) : null,
          paymentId: null,
          kind: 'STALE_ATTEMPT',
          severity: 'WARN',
          status: 'OPEN',
          expectedAmountPaise: att.amountPaise,
          actualAmountPaise: null,
          detail: `Stale payment attempt ${att.attemptId} in status ${att.status}`,
          createdAt: now,
          resolvedAt: null,
        },
      },
      { upsert: true }
    );
  }

  // Recover missing AUTO_RELEASE_HOLD timers if COMPLETED committed before timer scheduling
  let recoveredTimersCount = 0;
  const completedBookings = await db
    .collection('pay_bookings')
    .find({ status: 'COMPLETED', completedAt: { $ne: null } })
    .toArray();
  for (const cb of completedBookings) {
    const bId = String(cb.bookingId);
    const existingJob = await db
      .collection('pay_queue_jobs')
      .findOne({ dedupKey: `timer:auto_release:${bId}` });
    if (!existingJob) {
      await scheduleBookingPaymentTimers({ bookingId: bId });
      recoveredTimersCount += 1;
    }
  }

  const openReconItemsCount = await db
    .collection('pay_reconciliation_items')
    .countDocuments({ status: 'OPEN' });

  return {
    missingLedgerCount,
    staleAttemptCount: staleAttempts.length,
    routeUnavailableCount,
    recoveredTimersCount,
    openReconItemsCount,
  };
}

export async function recordRouteTransferHold(input: {
  bookingId: string;
  attemptId: string;
  paymentId: string;
  transferId: string;
  linkedAccountId: string;
  transferAmountPaise: bigint;
  currency?: string;
  onHold: boolean;
  providerStatus: string;
  operationId: string;
  actorId?: string;
}): Promise<{
  bookingStatus: BookingStatus;
  holdOrSettlementStatus: 'ROUTE_HELD' | 'CAPTURED_NO_ROUTE';
  duplicate: boolean;
}> {
  const db = await getPaymentsMongoDb();
  const existing = await db.collection('pay_route_transfers').findOne({
    $or: [{ operationId: input.operationId }, { transferId: input.transferId }],
  });
  if (existing) {
    const booking = await db.collection('pay_bookings').findOne({ bookingId: input.bookingId });
    return {
      bookingStatus: (booking ? String(booking.status) : 'PAYMENT_PENDING') as BookingStatus,
      holdOrSettlementStatus: existing.onHold ? 'ROUTE_HELD' : 'CAPTURED_NO_ROUTE',
      duplicate: true,
    };
  }

  const now = new Date();
  const holdStatus = input.onHold ? 'ROUTE_HELD' : 'CAPTURED_NO_ROUTE';
  const client = await getPaymentsMongoClient();
  const session = client.startSession();
  let finalBookingStatus: BookingStatus = 'PAYMENT_PENDING';

  try {
    await session.withTransaction(async () => {
      await db.collection('pay_route_transfers').insertOne(
        {
          operationId: input.operationId,
          bookingId: input.bookingId,
          attemptId: input.attemptId,
          paymentId: input.paymentId,
          transferId: input.transferId,
          linkedAccountId: input.linkedAccountId,
          transferAmountPaise: Long.fromBigInt(input.transferAmountPaise),
          currency: input.currency ?? 'INR',
          onHold: input.onHold,
          status: input.providerStatus,
          releaseStatus: input.onHold ? 'HELD' : 'UNHELD',
          settlementStatus: 'PENDING',
          releaseOperationId: null,
          releasedAt: null,
          settledAt: null,
          createdAt: now,
          updatedAt: now,
        },
        { session }
      );

      await db.collection('pay_payment_attempts').updateOne(
        { attemptId: input.attemptId },
        {
          $set: {
            providerTransferId: input.transferId,
            holdOrSettlementStatus: holdStatus,
            updatedAt: now,
          },
        },
        { session }
      );

      const booking = await db
        .collection('pay_bookings')
        .findOne({ bookingId: input.bookingId }, { session });

      if (booking) {
        finalBookingStatus = String(booking.status) as BookingStatus;
        if (
          input.onHold &&
          (finalBookingStatus === 'PAYMENT_PENDING' || finalBookingStatus === 'SIGNED')
        ) {
          assertValidBookingTransition(finalBookingStatus, 'FUNDS_SECURED');
          await db.collection('pay_bookings').updateOne(
            { bookingId: input.bookingId, version: Number(booking.version ?? 1) },
            { $set: { status: 'FUNDS_SECURED', isOpen: false, updatedAt: now }, $inc: { version: 1 } },
            { session }
          );
          finalBookingStatus = 'FUNDS_SECURED';
          await db.collection('pay_booking_events').insertOne(
            {
              eventId: `bev_${crypto.randomUUID()}`,
              bookingId: input.bookingId,
              eventType: 'FUNDS_SECURED',
              actorId: input.actorId ?? 'system:route',
              actorRole: 'SYSTEM',
              fromStatus: String(booking.status),
              toStatus: 'FUNDS_SECURED',
              reason: `Razorpay Route hold confirmed (transfer ${input.transferId})`,
              counterDeltaJson: null,
              createdAt: now,
            },
            { session }
          );
        }
      }

      await appendPaymentAuditEvent(
        {
          actorId: input.actorId ?? 'system:route',
          actorRole: 'SYSTEM',
          action: 'ROUTE_TRANSFER_RECORDED',
          resourceType: 'BOOKING',
          resourceId: input.bookingId,
          payload: {
            transferId: input.transferId,
            paymentId: input.paymentId,
            onHold: input.onHold,
            holdStatus,
          },
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }

  return {
    bookingStatus: finalBookingStatus,
    holdOrSettlementStatus: holdStatus,
    duplicate: false,
  };
}

export async function releaseRouteHoldForBooking(input: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR' | 'SYSTEM';
  releaseAdapter: {
    releaseTransferHold(transferId: string): Promise<{ onHold?: boolean; status?: string }>;
    fetchTransfer(transferId: string): Promise<{ onHold?: boolean; status?: string; settlementStatus?: string | null }>;
  };
}): Promise<{
  transferId: string;
  releaseStatus: 'RELEASE_REQUESTED' | 'SETTLED';
  reconciledAfterTimeout: boolean;
}> {
  const db = await getPaymentsMongoDb();
  const booking = await db.collection('pay_bookings').findOne({ bookingId: input.bookingId });
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${input.bookingId} not found`,
    });
  }

  const rawStatus = String(booking.status);
  if (Boolean(booking.isFrozen) || rawStatus === 'DISPUTED' || rawStatus === 'REFUNDED' || rawStatus === 'CANCELLED') {
    throw new AppProblemError({
      status: 409,
      code: 'RELEASE_BLOCKED_BY_DISPUTE_OR_REFUND',
      title: 'Release Blocked',
      detail: `Cannot release Route hold while booking is ${booking.isFrozen ? 'frozen/disputed' : rawStatus}.`,
    });
  }

  const bookingStatus = rawStatus as BookingStatus;
  if (bookingStatus !== 'COMPLETED') {
    throw new AppProblemError({
      status: 409,
      code: 'RELEASE_REQUIRES_COMPLETED_BOOKING',
      title: 'Deliverable Approval Required',
      detail: `Booking must be COMPLETED before releasing Route hold (current: ${bookingStatus}).`,
    });
  }

  const transfer = await db
    .collection('pay_route_transfers')
    .findOne({ bookingId: input.bookingId }, { sort: { createdAt: -1 } });

  if (!transfer || !transfer.transferId) {
    throw new AppProblemError({
      status: 409,
      code: 'ROUTE_TRANSFER_NOT_FOUND',
      title: 'Route Transfer Missing',
      detail: 'No Razorpay Route transfer exists for this booking (CAPTURED_NO_ROUTE).',
    });
  }

  const transferId = String(transfer.transferId);
  if (transfer.settlementStatus === 'SETTLED' || transfer.settlementStatus === 'processed') {
    return { transferId, releaseStatus: 'SETTLED', reconciledAfterTimeout: false };
  }
  if (transfer.releaseStatus === 'RELEASE_REQUESTED') {
    return { transferId, releaseStatus: 'RELEASE_REQUESTED', reconciledAfterTimeout: false };
  }

  const releaseOpId = `route_release:${input.bookingId}:${transferId}`;
  let reconciledAfterTimeout = false;
  let providerRes: { onHold?: boolean; status?: string; settlementStatus?: string | null };

  try {
    providerRes = await input.releaseAdapter.releaseTransferHold(transferId);
  } catch {
    // Ambiguous timeout recovery: reconcile with provider state before retrying
    providerRes = await input.releaseAdapter.fetchTransfer(transferId);
    if (providerRes.onHold === false) {
      reconciledAfterTimeout = true;
    } else {
      providerRes = await input.releaseAdapter.releaseTransferHold(transferId);
    }
  }

  const now = new Date();
  await db.collection('pay_route_transfers').updateOne(
    { transferId },
    {
      $set: {
        onHold: Boolean(providerRes.onHold),
        status: String(providerRes.status || 'pending'),
        releaseStatus: 'RELEASE_REQUESTED',
        releaseOperationId: releaseOpId,
        releasedAt: now,
        updatedAt: now,
      },
    }
  );

  await appendPaymentAuditEvent({
    actorId: input.actorId,
    actorRole: input.actorRole,
    action: 'ROUTE_HOLD_RELEASE_REQUESTED',
    resourceType: 'BOOKING',
    resourceId: input.bookingId,
    payload: {
      transferId,
      releaseOpId,
      reconciledAfterTimeout,
    },
  });

  return { transferId, releaseStatus: 'RELEASE_REQUESTED', reconciledAfterTimeout };
}

export async function processRouteWebhookEvent(input: {
  eventId: string;
  eventType: 'transfer.processed' | 'settlement.processed';
  transferId: string;
  paymentId?: string;
  amountPaise: bigint;
  currency: string;
  providerStatus: string;
  settlementStatus?: string | null;
  onHold: boolean;
  payloadHash: string;
}): Promise<{
  outcome:
    | 'SETTLED_VIA_ROUTE'
    | 'TRANSFER_RELEASED_SETTLEMENT_PENDING'
    | 'DUPLICATE'
    | 'RECONCILIATION_REQUIRED'
    | 'IGNORED';
  bookingId?: string;
  detail: string;
}> {
  const db = await getPaymentsMongoDb();
  const now = new Date();
  const existingEvent = await db.collection('pay_webhook_events').findOne({ eventId: input.eventId });
  if (existingEvent && existingEvent.status === 'PROCESSED') {
    return { outcome: 'DUPLICATE', detail: `Webhook event ${input.eventId} already processed.` };
  }

  if (!existingEvent) {
    try {
      await db.collection('pay_webhook_events').insertOne({
        eventId: input.eventId,
        provider: 'RAZORPAY',
        eventType: input.eventType,
        orderId: null,
        paymentId: input.paymentId ?? null,
        transferId: input.transferId,
        amountPaise: Long.fromBigInt(input.amountPaise),
        currency: input.currency,
        payloadHash: input.payloadHash,
        status: 'RECEIVED',
        businessOpId: `route_settled:${input.transferId}`,
        errorDetail: null,
        processedAt: null,
        createdAt: now,
      });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        return { outcome: 'DUPLICATE', detail: `Webhook event ${input.eventId} already recorded.` };
      }
      throw err;
    }
  }

  const transfer = await db
    .collection('pay_route_transfers')
    .findOne({ transferId: input.transferId });
  if (!transfer) {
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'IGNORED', errorDetail: 'Unknown transferId', processedAt: now } }
    );
    return { outcome: 'IGNORED', detail: `Unknown transfer ${input.transferId}` };
  }

  const bookingId = String(transfer.bookingId);
  const expectedPaise = fromBsonInt64(transfer.transferAmountPaise);
  if (input.amountPaise !== expectedPaise || input.currency !== String(transfer.currency || 'INR')) {
    await db.collection('pay_reconciliation_items').insertOne({
      reconId: `rec_${crypto.randomUUID()}`,
      bookingId,
      attemptId: String(transfer.attemptId),
      orderId: null,
      paymentId: input.paymentId ?? String(transfer.paymentId),
      kind: 'ROUTE_AMOUNT_MISMATCH',
      severity: 'CRITICAL',
      status: 'OPEN',
      expectedAmountPaise: transfer.transferAmountPaise,
      actualAmountPaise: Long.fromBigInt(input.amountPaise),
      detail: `Route settlement mismatch for transfer ${input.transferId}`,
      createdAt: now,
      resolvedAt: null,
    });
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'RECONCILIATION_REQUIRED', processedAt: now } }
    );
    return { outcome: 'RECONCILIATION_REQUIRED', bookingId, detail: 'Route amount mismatch' };
  }

  if (input.onHold) {
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'PROCESSED', processedAt: now } }
    );
    return { outcome: 'IGNORED', bookingId, detail: 'Transfer still on hold.' };
  }

  if (input.eventType === 'transfer.processed') {
    await db.collection('pay_route_transfers').updateOne(
      { transferId: input.transferId },
      {
        $set: {
          onHold: false,
          status: input.providerStatus,
          releaseStatus: 'RELEASED',
          settlementStatus:
            transfer.settlementStatus === 'SETTLED' ? 'SETTLED' : 'PENDING',
          updatedAt: now,
        },
      }
    );
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'PROCESSED', processedAt: now } }
    );
    return {
      outcome: 'TRANSFER_RELEASED_SETTLEMENT_PENDING',
      bookingId,
      detail: `Transfer ${input.transferId} processed; awaiting settlement.processed confirmation.`,
    };
  }

  // Only settlement.processed confirms actual settlement
  const booking = await db.collection('pay_bookings').findOne({ bookingId });
  if (booking) {
    await postLedgerEntry({
      idempotencyKey: `route_settled:${input.transferId}`,
      bookingId,
      eventType: 'ROUTE_SETTLEMENT_CONFIRMED',
      actorId: 'webhook:razorpay',
      actorRole: 'SYSTEM',
      reason: `Razorpay Route settlement confirmed for transfer ${input.transferId}`,
      lines: [
        {
          accountCode: 'ESCROW_HELD',
          ownerType: 'PLATFORM',
          ownerId: 'adzunova',
          currency: input.currency,
          direction: 'DEBIT',
          amountPaise: expectedPaise,
        },
        {
          accountCode: 'CREATOR_PAYABLE',
          ownerType: 'CREATOR',
          ownerId: String(booking.creatorId),
          currency: input.currency,
          direction: 'CREDIT',
          amountPaise: expectedPaise,
        },
      ],
    });
  }

  await db.collection('pay_route_transfers').updateOne(
    { transferId: input.transferId },
    {
      $set: {
        onHold: false,
        status: input.providerStatus,
        releaseStatus: 'RELEASED',
        settlementStatus: 'SETTLED',
        settledAt: now,
        updatedAt: now,
      },
    }
  );
  await db.collection('pay_payment_attempts').updateOne(
    { attemptId: transfer.attemptId },
    { $set: { holdOrSettlementStatus: 'SETTLED_VIA_ROUTE', updatedAt: now } }
  );
  await db.collection('pay_webhook_events').updateOne(
    { eventId: input.eventId },
    { $set: { status: 'PROCESSED', processedAt: now } }
  );

  return {
    outcome: 'SETTLED_VIA_ROUTE',
    bookingId,
    detail: `Transfer ${input.transferId} confirmed settled.`,
  };
}

export const PAYMENT_TIMER_POLICY_VERSION = 'timer_v1_2026_12';

export const PAYMENT_TIMER_RULES = {
  PAYMENT_EXPIRE_48H: {
    policyVersion: PAYMENT_TIMER_POLICY_VERSION,
    startEvent: 'SIGNED',
    deadlineHours: 48,
    eligibleStates: ['SIGNED', 'PAYMENT_PENDING'] as const,
    requiresApproval: false,
  },
  AUTO_RELEASE_HOLD_7D: {
    policyVersion: PAYMENT_TIMER_POLICY_VERSION,
    startEvent: 'COMPLETED',
    deadlineHours: 168,
    eligibleStates: ['COMPLETED'] as const,
    requiresApproval: false,
  },
  AUTO_REFUND_NO_DELIVERY: {
    policyVersion: PAYMENT_TIMER_POLICY_VERSION,
    startEvent: 'FUNDS_SECURED',
    graceHoursAfterDeliveryDate: 24,
    eligibleStates: ['FUNDS_SECURED', 'IN_PRODUCTION'] as const,
    requiresApproval: true,
    pendingDecision: 'Q-04: Auto-refund rules and cancellation percentages pending counsel approval.',
  },
} as const;

export async function scheduleBookingPaymentTimers(params: {
  bookingId: string;
  nowOverride?: Date;
  autoRefundPolicyApproved?: boolean;
}): Promise<{ timerPolicyVersion: string; paymentExpiresAt: string | null; autoReleaseAt: string | null; autoRefundAt: string | null }> {
  const db = await getPaymentsMongoDb();
  const booking = await db.collection('pay_bookings').findOne({ bookingId: params.bookingId });
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} not found`,
    });
  }

  const now = params.nowOverride ?? new Date();
  const existingDeadlines = (booking.timerDeadlines as Record<string, unknown> | undefined) ?? {};
  const paymentExpiresAt =
    existingDeadlines.paymentExpiresAt
      ? String(existingDeadlines.paymentExpiresAt)
      : booking.status === 'SIGNED' || booking.status === 'PAYMENT_PENDING'
        ? new Date(now.getTime() + PAYMENT_TIMER_RULES.PAYMENT_EXPIRE_48H.deadlineHours * 3600_000).toISOString()
        : null;
  const autoReleaseAt =
    existingDeadlines.autoReleaseAt
      ? String(existingDeadlines.autoReleaseAt)
      : booking.completedAt
        ? new Date(
            new Date(booking.completedAt as Date | string).getTime() +
              PAYMENT_TIMER_RULES.AUTO_RELEASE_HOLD_7D.deadlineHours * 3600_000
          ).toISOString()
        : null;
  const deliveryBase = booking.deliveryDate ? new Date(`${String(booking.deliveryDate)}T23:59:59+05:30`) : null;
  const autoRefundAt =
    existingDeadlines.autoRefundAt
      ? String(existingDeadlines.autoRefundAt)
      : deliveryBase && !Number.isNaN(deliveryBase.getTime())
        ? new Date(
            deliveryBase.getTime() +
              PAYMENT_TIMER_RULES.AUTO_REFUND_NO_DELIVERY.graceHoursAfterDeliveryDate * 3600_000
          ).toISOString()
        : null;

  const autoRefundApproved =
    typeof booking.autoRefundPolicyApproved === 'boolean'
      ? booking.autoRefundPolicyApproved
      : Boolean(params.autoRefundPolicyApproved);

  await db.collection('pay_bookings').updateOne(
    { bookingId: params.bookingId },
    {
      $set: {
        timerPolicyVersion: booking.timerPolicyVersion ?? PAYMENT_TIMER_POLICY_VERSION,
        autoRefundPolicyApproved: autoRefundApproved,
        pendingTimerDecision: autoRefundApproved
          ? null
          : PAYMENT_TIMER_RULES.AUTO_REFUND_NO_DELIVERY.pendingDecision,
        timerDeadlines: {
          paymentExpiresAt,
          autoReleaseAt,
          autoRefundAt,
        },
        updatedAt: now,
      },
    }
  );

  const queue = new MongoQueueAdapter();
  if (autoReleaseAt) {
    await queue.enqueue({
      queueName: 'payments_default',
      jobType: 'AUTO_RELEASE_HOLD',
      dedupKey: `timer:auto_release:${params.bookingId}`,
      payload: { bookingId: params.bookingId },
      runAt: new Date(autoReleaseAt),
    });
  }
  if (autoRefundAt && autoRefundApproved) {
    await queue.enqueue({
      queueName: 'payments_default',
      jobType: 'AUTO_REFUND_DELIVERY',
      dedupKey: `timer:auto_refund:${params.bookingId}`,
      payload: { bookingId: params.bookingId },
      runAt: new Date(autoRefundAt),
    });
  }

  return {
    timerPolicyVersion: String(booking.timerPolicyVersion ?? PAYMENT_TIMER_POLICY_VERSION),
    paymentExpiresAt,
    autoReleaseAt,
    autoRefundAt,
  };
}

export async function requestAndExecuteBookingRefund(input: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR' | 'ADMIN' | 'SYSTEM';
  approvedBy?: string | null;
  amountPaiseOverride?: bigint;
  reason: string;
  allowDuringDisputeResolution?: boolean;
  gateway: {
    createRefund(p: {
      paymentId: string;
      amountPaise: bigint;
      reverseTransfer?: boolean;
      notes?: Record<string, string>;
    }): Promise<{ id: string; paymentId: string; amount: number; currency: string; status: string }>;
    fetchPaymentRefunds(
      paymentId: string
    ): Promise<Array<{ id: string; paymentId: string; amount: number; currency: string; status: string }>>;
  };
}): Promise<{
  refundId: string;
  providerRefundId: string;
  status: 'PROCESSING' | 'CONFIRMED' | 'FAILED';
  amountPaise: string;
  reconciledAfterTimeout: boolean;
}> {
  const db = await getPaymentsMongoDb();
  const booking = await db.collection('pay_bookings').findOne({ bookingId: input.bookingId });
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${input.bookingId} not found`,
    });
  }

  // Maker-checker enforcement for manual admin refunds
  if (input.actorRole === 'ADMIN') {
    if (!input.approvedBy || input.approvedBy.trim() === '' || input.approvedBy === input.actorId) {
      throw new AppProblemError({
        status: 409,
        code: 'MAKER_CHECKER_REQUIRED',
        title: 'Maker-Checker Approval Required',
        detail: 'Admin-initiated refunds require approval from a different admin (approvedBy !== actorId).',
      });
    }
  }

  if (Boolean(booking.isFrozen) && !input.allowDuringDisputeResolution) {
    throw new AppProblemError({
      status: 409,
      code: 'REFUND_BLOCKED_BY_FREEZE',
      title: 'Refund Blocked',
      detail: 'Booking is frozen/disputed. Resolve the dispute with maker-checker approval before refunding.',
    });
  }

  const attempt = await db
    .collection('pay_payment_attempts')
    .findOne({ bookingId: input.bookingId, status: 'CAPTURED' }, { sort: { createdAt: -1 } });

  if (!attempt || !attempt.providerPaymentId) {
    throw new AppProblemError({
      status: 409,
      code: 'NO_CAPTURED_PAYMENT_FOR_REFUND',
      title: 'No Captured Payment',
      detail: 'Cannot refund a booking without a captured provider payment.',
    });
  }

  const capturedPaise = fromBsonInt64(attempt.amountPaise);
  const priorRefunds = await db
    .collection('pay_refunds')
    .find({
      bookingId: input.bookingId,
      status: { $in: ['REQUESTED', 'PROCESSING', 'CONFIRMED'] },
    })
    .toArray();
  const alreadyRefundedOrInFlight = priorRefunds.reduce(
    (sum, r) => sum + fromBsonInt64(r.amountPaise),
    BigInt(0)
  );
  const eligiblePaise = capturedPaise - alreadyRefundedOrInFlight;
  const targetPaise = input.amountPaiseOverride ?? eligiblePaise;

  if (targetPaise <= BigInt(0) || targetPaise > eligiblePaise) {
    throw new AppProblemError({
      status: 409,
      code: 'INSUFFICIENT_REFUNDABLE_BALANCE',
      title: 'Invalid Refund Amount',
      detail: `Requested refund (${targetPaise.toString()} paise) exceeds eligible balance (${eligiblePaise.toString()} paise).`,
    });
  }

  const routeTransfer = await db
    .collection('pay_route_transfers')
    .findOne({ bookingId: input.bookingId }, { sort: { createdAt: -1 } });
  const reverseTransfer = Boolean(routeTransfer);

  const refundId = `rfnd_${crypto.randomUUID()}`;
  const operationId = `refund:${input.bookingId}:${attempt.attemptId}:${priorRefunds.length + 1}`;
  const paymentId = String(attempt.providerPaymentId);
  const now = new Date();

  await db.collection('pay_refunds').insertOne({
    refundId,
    operationId,
    bookingId: input.bookingId,
    attemptId: String(attempt.attemptId),
    paymentId,
    amountPaise: Long.fromBigInt(targetPaise),
    currency: String(attempt.currency || 'INR'),
    status: 'REQUESTED',
    providerRefundId: null,
    reverseTransfer,
    reason: input.reason.slice(0, 240),
    requestedBy: input.actorId,
    requestedRole: input.actorRole,
    approvedBy: input.approvedBy ?? null,
    createdAt: now,
    updatedAt: now,
  });

  let reconciledAfterTimeout = false;
  let providerRes: { id: string; paymentId: string; amount: number; currency: string; status: string };
  try {
    providerRes = await input.gateway.createRefund({
      paymentId,
      amountPaise: targetPaise,
      reverseTransfer,
      notes: { bookingId: input.bookingId, refundId, operationId },
    });
  } catch {
    const existingList = await input.gateway.fetchPaymentRefunds(paymentId);
    const matched = existingList.find((r) => BigInt(r.amount) === targetPaise);
    if (matched) {
      providerRes = matched;
      reconciledAfterTimeout = true;
    } else {
      await db.collection('pay_refunds').updateOne(
        { refundId },
        { $set: { status: 'FAILED', updatedAt: new Date() } }
      );
      throw new AppProblemError({
        status: 502,
        code: 'REFUND_PROVIDER_TIMEOUT',
        title: 'Refund Provider Unavailable',
        detail: 'Refund call timed out and no matching refund was found on Razorpay.',
      });
    }
  }

  const mappedStatus =
    providerRes.status === 'failed'
      ? 'FAILED'
      : 'PROCESSING';

  await db.collection('pay_refunds').updateOne(
    { refundId },
    {
      $set: {
        providerRefundId: providerRes.id,
        status: mappedStatus,
        updatedAt: new Date(),
      },
    }
  );

  await appendPaymentAuditEvent({
    actorId: input.actorId,
    actorRole: input.actorRole === 'ADMIN' ? 'ADMIN' : input.actorRole === 'CREATOR' ? 'CREATOR' : input.actorRole === 'BRAND' ? 'BRAND' : 'SYSTEM',
    action: 'BOOKING_REFUND_REQUESTED',
    resourceType: 'BOOKING',
    resourceId: input.bookingId,
    payload: {
      refundId,
      providerRefundId: providerRes.id,
      amountPaise: targetPaise.toString(),
      reverseTransfer,
      approvedBy: input.approvedBy ?? null,
      reconciledAfterTimeout,
    },
  });

  return {
    refundId,
    providerRefundId: providerRes.id,
    status: mappedStatus,
    amountPaise: targetPaise.toString(),
    reconciledAfterTimeout,
  };
}

export async function processRefundWebhookEvent(input: {
  eventId: string;
  eventType: 'refund.processed' | 'refund.failed';
  refundId: string;
  paymentId: string;
  amountPaise: bigint;
  currency: string;
  payloadHash: string;
}): Promise<{
  outcome: 'REFUND_CONFIRMED' | 'REFUND_FAILED' | 'DUPLICATE' | 'IGNORED';
  bookingId?: string;
  detail: string;
}> {
  const db = await getPaymentsMongoDb();
  const now = new Date();
  const existingEvent = await db.collection('pay_webhook_events').findOne({ eventId: input.eventId });
  if (existingEvent && existingEvent.status === 'PROCESSED') {
    return { outcome: 'DUPLICATE', detail: `Webhook event ${input.eventId} already processed.` };
  }

  if (!existingEvent) {
    try {
      await db.collection('pay_webhook_events').insertOne({
        eventId: input.eventId,
        provider: 'RAZORPAY',
        eventType: input.eventType,
        orderId: null,
        paymentId: input.paymentId,
        refundId: input.refundId,
        amountPaise: Long.fromBigInt(input.amountPaise),
        currency: input.currency,
        payloadHash: input.payloadHash,
        status: 'RECEIVED',
        businessOpId: `refund_event:${input.refundId}`,
        errorDetail: null,
        processedAt: null,
        createdAt: now,
      });
    } catch (err: unknown) {
      if ((err as { code?: number })?.code === 11000) {
        return { outcome: 'DUPLICATE', detail: `Webhook event ${input.eventId} already recorded.` };
      }
      throw err;
    }
  }

  const refundDoc = await db.collection('pay_refunds').findOne({
    $or: [{ providerRefundId: input.refundId }, { refundId: input.refundId }],
  });
  if (!refundDoc) {
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'IGNORED', errorDetail: 'Unknown refundId', processedAt: now } }
    );
    return { outcome: 'IGNORED', detail: `Unknown refund ${input.refundId}` };
  }

  const bookingId = String(refundDoc.bookingId);
  if (input.eventType === 'refund.failed') {
    await db.collection('pay_refunds').updateOne(
      { refundId: refundDoc.refundId },
      { $set: { status: 'FAILED', updatedAt: now } }
    );
    await db.collection('pay_webhook_events').updateOne(
      { eventId: input.eventId },
      { $set: { status: 'PROCESSED', processedAt: now } }
    );
    return { outcome: 'REFUND_FAILED', bookingId, detail: `Refund ${input.refundId} failed.` };
  }

  const expectedPaise = fromBsonInt64(refundDoc.amountPaise);
  const booking = await db.collection('pay_bookings').findOne({ bookingId });
  if (booking) {
    await postLedgerEntry({
      idempotencyKey: `refund_confirmed:${input.refundId}`,
      bookingId,
      eventType: 'REFUND_CONFIRMED',
      actorId: 'webhook:razorpay',
      actorRole: 'SYSTEM',
      reason: `Razorpay refund ${input.refundId} confirmed`,
      lines: [
        {
          accountCode: 'ESCROW_HELD',
          ownerType: 'PLATFORM',
          ownerId: 'adzunova',
          currency: input.currency,
          direction: 'DEBIT',
          amountPaise: expectedPaise,
        },
        {
          accountCode: 'REFUND_PAYABLE',
          ownerType: 'BRAND',
          ownerId: String(booking.brandId),
          currency: input.currency,
          direction: 'CREDIT',
          amountPaise: expectedPaise,
        },
      ],
    });
  }

  await db.collection('pay_refunds').updateOne(
    { refundId: refundDoc.refundId },
    { $set: { status: 'CONFIRMED', confirmedAt: now, updatedAt: now } }
  );
  await db.collection('pay_webhook_events').updateOne(
    { eventId: input.eventId },
    { $set: { status: 'PROCESSED', processedAt: now } }
  );

  return { outcome: 'REFUND_CONFIRMED', bookingId, detail: `Refund ${input.refundId} confirmed.` };
}

export async function runDuePaymentTimers(params: {
  nowOverride?: Date;
  workerId?: string;
  releaseAdapter?: {
    releaseTransferHold(transferId: string): Promise<{ onHold?: boolean; status?: string }>;
    fetchTransfer(transferId: string): Promise<{ onHold?: boolean; status?: string; settlementStatus?: string | null }>;
  };
  refundGateway?: Parameters<typeof requestAndExecuteBookingRefund>[0]['gateway'];
}): Promise<{
  expiredCount: number;
  releasedCount: number;
  refundedCount: number;
  blockedCount: number;
}> {
  const db = await getPaymentsMongoDb();
  const now = params.nowOverride ?? new Date();
  let expiredCount = 0;
  let releasedCount = 0;
  let refundedCount = 0;
  let blockedCount = 0;

  // 1. Payment window expiry (48h) — includes legacy records without timerDeadlines
  const pendingPayBookings = await db
    .collection('pay_bookings')
    .find({ status: { $in: ['SIGNED', 'PAYMENT_PENDING'] } })
    .toArray();

  for (const b of pendingPayBookings) {
    const bookingId = String(b.bookingId);
    const captured = await db
      .collection('pay_payment_attempts')
      .findOne({ bookingId, status: 'CAPTURED' });
    if (captured || Boolean(b.isFrozen)) continue;

    const deadlines = (b.timerDeadlines as Record<string, unknown> | undefined) ?? {};
    const expIso = deadlines.paymentExpiresAt ?? b.expiresAt;
    if (!expIso || now.getTime() < new Date(String(expIso)).getTime()) continue;

    const updated = await db.collection('pay_bookings').findOneAndUpdate(
      { bookingId, version: Number(b.version ?? 1), status: { $in: ['SIGNED', 'PAYMENT_PENDING'] } },
      { $set: { status: 'EXPIRED', isOpen: false, updatedAt: now }, $inc: { version: 1 } }
    );
    if (updated) {
      expiredCount += 1;
      await appendPaymentAuditEvent({
        actorId: params.workerId ?? 'system:timer',
        actorRole: 'SYSTEM',
        action: 'PAYMENT_WINDOW_EXPIRED',
        resourceType: 'BOOKING',
        resourceId: bookingId,
        payload: { policyVersion: String(b.timerPolicyVersion ?? PAYMENT_TIMER_POLICY_VERSION) },
      });
    }
  }

  // 2. Auto-release hold after 7 days on COMPLETED bookings (respects dispute freeze & CAPTURED_NO_ROUTE)
  if (params.releaseAdapter) {
    const completedBookings = await db
      .collection('pay_bookings')
      .find({ status: 'COMPLETED' })
      .toArray();
    for (const b of completedBookings) {
      const bookingId = String(b.bookingId);
      const deadlines = (b.timerDeadlines as Record<string, unknown> | undefined) ?? {};
      const relIso =
        deadlines.autoReleaseAt ??
        (b.completedAt
          ? new Date(
              new Date(b.completedAt as Date | string).getTime() +
                PAYMENT_TIMER_RULES.AUTO_RELEASE_HOLD_7D.deadlineHours * 3600_000
            ).toISOString()
          : null);
      if (!relIso || now.getTime() < new Date(String(relIso)).getTime()) continue;

      try {
        const res = await releaseRouteHoldForBooking({
          bookingId,
          actorId: params.workerId ?? 'system:timer',
          actorRole: 'SYSTEM',
          releaseAdapter: params.releaseAdapter,
        });
        if (res.releaseStatus === 'RELEASE_REQUESTED') releasedCount += 1;
      } catch {
        blockedCount += 1;
      }
    }
  }

  // 3. Auto-refund on missed delivery deadline (only if autoRefundPolicyApproved === true)
  if (params.refundGateway) {
    const fundedBookings = await db
      .collection('pay_bookings')
      .find({ status: { $in: ['FUNDS_SECURED', 'IN_PRODUCTION'] } })
      .toArray();
    for (const b of fundedBookings) {
      const bookingId = String(b.bookingId);
      if (!b.autoRefundPolicyApproved) {
        blockedCount += 1;
        continue;
      }
      const deadlines = (b.timerDeadlines as Record<string, unknown> | undefined) ?? {};
      const refIso = deadlines.autoRefundAt;
      if (!refIso || now.getTime() < new Date(String(refIso)).getTime()) continue;

      try {
        await requestAndExecuteBookingRefund({
          bookingId,
          actorId: params.workerId ?? 'system:timer',
          actorRole: 'SYSTEM',
          reason: 'Auto-refund triggered: creator missed delivery deadline',
          gateway: params.refundGateway,
        });
        refundedCount += 1;
      } catch {
        blockedCount += 1;
      }
    }
  }

  return { expiredCount, releasedCount, refundedCount, blockedCount };
}
