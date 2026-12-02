import crypto from 'node:crypto';
import { Long } from 'mongodb';
import { getPaymentsMongoClient, getPaymentsMongoDb } from './client';
import { appendPaymentAuditEvent } from './audit';
import { enqueueOutboxEvent } from './outbox';
import { getLedgerAccountBalance, postLedgerEntry, type LedgerLineInput } from './ledger';
import { extractBookingDeliverySnapshot } from './deliverables';
import { AppProblemError } from '@adzunova/problem-details';

function extractReleaseQuotePaise(quoteSnapshot: Record<string, unknown>): {
  brandTotalPayablePaise: bigint;
  platformRevenuePaise: bigint;
  gstPaise: bigint;
  creatorFeePaise: bigint;
  tdsPaise: bigint;
  creatorNetPayoutPaise: bigint;
} {
  const breakdown = (quoteSnapshot.breakdown as Record<string, unknown> | undefined) ?? quoteSnapshot;
  const exact =
    (breakdown.exactPaise as Record<string, unknown> | undefined) ??
    (quoteSnapshot.exactPaise as Record<string, unknown> | undefined) ??
    (quoteSnapshot.paise as Record<string, unknown> | undefined);

  const toPaise = (exactVal: unknown, inrVal: unknown): bigint => {
    if (exactVal !== undefined && exactVal !== null) {
      return BigInt(String(exactVal));
    }
    return BigInt(Math.round(Number(inrVal ?? 0) * 100));
  };

  const brandFeePaise = toPaise(exact?.brandFeePaise, breakdown.brandFeeAmount);
  const creatorFeePaise = toPaise(exact?.creatorFeePaise, breakdown.commissionAmount);
  const gstPaise = toPaise(exact?.gstPaise, breakdown.gstAmount);
  const tdsPaise = toPaise(exact?.tdsPaise, 0);
  const creatorNetPayoutPaise = toPaise(exact?.creatorNetPayoutPaise, breakdown.creatorNetPayout);
  const brandTotalPayablePaise = toPaise(
    exact?.brandTotalPayablePaise ?? exact?.totalBrandPayablePaise,
    breakdown.totalBrandPayable
  );
  const platformRevenuePaise = brandFeePaise + creatorFeePaise;

  return {
    brandTotalPayablePaise,
    platformRevenuePaise,
    gstPaise,
    creatorFeePaise,
    tdsPaise,
    creatorNetPayoutPaise,
  };
}

const ENCRYPTION_ALGO = 'aes-256-gcm';

function getPaymentsEncryptionKey(): Buffer {
  const b64 = process.env.PAYMENTS_ENCRYPTION_KEY || process.env.TOKEN_ENCRYPTION_KEY;
  if (!b64) {
    if (process.env.NODE_ENV === 'production') {
      throw new AppProblemError({
        status: 500,
        code: 'ENCRYPTION_KEY_MISSING',
        title: 'Encryption Key Missing',
        detail: 'PAYMENTS_ENCRYPTION_KEY or TOKEN_ENCRYPTION_KEY is required in production.',
      });
    }
    return Buffer.from('01234567890123456789012345678901', 'utf8');
  }
  const buf = Buffer.from(b64, 'base64');
  if (buf.length !== 32) {
    throw new Error(`Encryption key must be 32 bytes; got ${buf.length}`);
  }
  return buf;
}

export function encryptSensitiveField(plaintext: string): { ciphertext: string; nonce: string } {
  const key = getPaymentsEncryptionKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv(ENCRYPTION_ALGO, key, iv);
  let encrypted = cipher.update(plaintext, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  const tag = cipher.getAuthTag().toString('hex');
  return { ciphertext: `${encrypted}:${tag}`, nonce: iv.toString('hex') };
}

export function maskPan(pan: string): string {
  const clean = pan.trim().toUpperCase();
  if (clean.length < 10) return '**********';
  return `${clean.slice(0, 5)}****${clean.slice(9)}`;
}

export function maskBankAccount(accountNumber: string): string {
  const clean = accountNumber.replace(/\s+/g, '');
  if (clean.length <= 4) return '****';
  return `${'*'.repeat(clean.length - 4)}${clean.slice(-4)}`;
}

export function hashSensitiveFingerprint(value: string): string {
  const secret = process.env.AUTH_SESSION_SECRET || 'adzunova-dev-hmac-secret-2026';
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}

function toBsonInt64(val: bigint): Long {
  return Long.fromBigInt(val);
}

function fromBsonInt64(val: unknown): bigint {
  if (typeof val === 'bigint') return val;
  if (typeof val === 'number') return BigInt(Math.trunc(val));
  if (val && typeof val === 'object' && 'toBigInt' in val && typeof (val as Long).toBigInt === 'function') {
    return (val as Long).toBigInt();
  }
  return BigInt(String(val ?? 0));
}

export interface CreatorKycView {
  kycId: string;
  creatorId: string;
  panStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'FAILED';
  panMasked: string | null;
  panProvider: string;
  panProviderRef: string | null;
  panVerifiedAt: string | null;
  idProofAssetId: string | null;
}

export interface CreatorBankView {
  bankAccountId: string;
  creatorId: string;
  version: number;
  isActive: boolean;
  accountHolderName: string;
  ifsc: string;
  accountNumberMasked: string;
  validationStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'FAILED';
  validationProvider: string;
  validationProviderRef: string | null;
  pennyDropVerifiedAt: string | null;
  coolingOffEndsAt: string;
  coolingOffActive: boolean;
}

export interface WithdrawalRecordView {
  withdrawalId: string;
  creatorId: string;
  bankAccountId: string;
  bankAccountVersion: number;
  amountPaise: string;
  currency: string;
  idempotencyKey: string;
  provider: string;
  providerPayoutId: string | null;
  status: 'QUEUED' | 'SUBMITTED' | 'PENDING' | 'PAID' | 'FAILED' | 'RECONCILE_REQUIRED';
  failureReason: string | null;
  requestedAt: string;
  submittedAt: string | null;
  completedAt: string | null;
}

export async function upsertCreatorPanKyc(params: {
  creatorId: string;
  pan: string;
  idProofAssetId?: string | null;
  panStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'FAILED';
  provider: string;
  providerRef?: string | null;
  nowOverride?: Date;
}): Promise<CreatorKycView> {
  const cleanPan = params.pan.trim().toUpperCase();
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(cleanPan)) {
    throw new AppProblemError({
      status: 400,
      code: 'INVALID_PAN_FORMAT',
      title: 'Invalid PAN Format',
      detail: 'PAN must match standard 10-character format (e.g., ABCDE1234F).',
    });
  }

  const db = await getPaymentsMongoDb();
  const now = params.nowOverride ?? new Date();
  const panMasked = maskPan(cleanPan);
  const panHash = hashSensitiveFingerprint(`pan:${cleanPan}`);
  const enc = encryptSensitiveField(cleanPan);
  const kycId = `kyc_${crypto.randomUUID()}`;

  const existing = await db.collection('pay_creator_kyc').findOne({ creatorId: params.creatorId });
  await db.collection('pay_creator_kyc').updateOne(
    { creatorId: params.creatorId },
    {
      $setOnInsert: { kycId, creatorId: params.creatorId, createdAt: now },
      $set: {
        panStatus: params.panStatus,
        panMasked,
        panHash,
        panCiphertext: enc.ciphertext,
        panNonce: enc.nonce,
        panProvider: params.provider,
        panProviderRef: params.providerRef ?? null,
        panVerifiedAt: params.panStatus === 'VERIFIED' ? now : null,
        idProofAssetId: params.idProofAssetId ?? null,
        updatedAt: now,
      },
    },
    { upsert: true }
  );

  await appendPaymentAuditEvent({
    actorId: params.creatorId,
    actorRole: 'CREATOR',
    action: 'CREATOR_PAN_KYC_UPDATED',
    resourceType: 'CreatorKyc',
    resourceId: existing ? String(existing.kycId) : kycId,
    payload: {
      panMasked,
      panStatus: params.panStatus,
      provider: params.provider,
    },
  });

  return {
    kycId: existing ? String(existing.kycId) : kycId,
    creatorId: params.creatorId,
    panStatus: params.panStatus,
    panMasked,
    panProvider: params.provider,
    panProviderRef: params.providerRef ?? null,
    panVerifiedAt: params.panStatus === 'VERIFIED' ? now.toISOString() : null,
    idProofAssetId: params.idProofAssetId ?? null,
  };
}

export async function addOrReplaceCreatorBankAccount(params: {
  creatorId: string;
  accountHolderName: string;
  ifsc: string;
  accountNumber: string;
  validationStatus: 'UNVERIFIED' | 'PENDING' | 'VERIFIED' | 'FAILED';
  validationProvider: string;
  validationProviderRef?: string | null;
  coolingOffHours?: number;
  nowOverride?: Date;
}): Promise<CreatorBankView> {
  const holder = params.accountHolderName.trim();
  const cleanIfsc = params.ifsc.trim().toUpperCase();
  const cleanAcct = params.accountNumber.replace(/\s+/g, '');

  if (holder.length < 2) {
    throw new AppProblemError({
      status: 400,
      code: 'INVALID_ACCOUNT_HOLDER',
      title: 'Invalid Account Holder Name',
      detail: 'Account holder name is required.',
    });
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
    throw new AppProblemError({
      status: 400,
      code: 'INVALID_IFSC',
      title: 'Invalid IFSC Code',
      detail: 'IFSC must be an 11-character alphanumeric code with 0 as the 5th character.',
    });
  }
  if (!/^\d{6,18}$/.test(cleanAcct)) {
    throw new AppProblemError({
      status: 400,
      code: 'INVALID_BANK_ACCOUNT',
      title: 'Invalid Bank Account Number',
      detail: 'Bank account number must be 6 to 18 digits.',
    });
  }

  const fingerprint = hashSensitiveFingerprint(`bank:${cleanIfsc}:${cleanAcct}`);
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const now = params.nowOverride ?? new Date();
  const coolingHours = Math.max(0, params.coolingOffHours ?? 24);
  const coolingOffEndsAt = new Date(now.getTime() + coolingHours * 3600_000);
  const enc = encryptSensitiveField(cleanAcct);
  const masked = maskBankAccount(cleanAcct);

  const conflict = await db.collection('pay_creator_bank_accounts').findOne({
    accountFingerprintHash: fingerprint,
    isActive: true,
    creatorId: { $ne: params.creatorId },
  });
  if (conflict) {
    throw new AppProblemError({
      status: 409,
      code: 'BANK_ACCOUNT_ALREADY_LINKED',
      title: 'Bank Account Already Linked',
      detail: 'This bank account is already linked to another creator account.',
    });
  }

  const session = client.startSession();
  let createdDoc: Record<string, unknown> | null = null;
  try {
    await session.withTransaction(async () => {
      const col = db.collection('pay_creator_bank_accounts');
      await col.updateMany(
        { creatorId: params.creatorId, isActive: true },
        { $set: { isActive: false, updatedAt: now } },
        { session }
      );

      const latest = await col
        .find({ creatorId: params.creatorId }, { session })
        .sort({ version: -1 })
        .limit(1)
        .toArray();
      const nextVersion = (Number(latest[0]?.version ?? 0) || 0) + 1;

      const doc = {
        bankAccountId: `bank_${crypto.randomUUID()}`,
        creatorId: params.creatorId,
        version: nextVersion,
        isActive: true,
        accountHolderName: holder,
        ifsc: cleanIfsc,
        accountNumberMasked: masked,
        accountFingerprintHash: fingerprint,
        accountCiphertext: enc.ciphertext,
        accountNonce: enc.nonce,
        validationStatus: params.validationStatus,
        validationProvider: params.validationProvider,
        validationProviderRef: params.validationProviderRef ?? null,
        pennyDropVerifiedAt: params.validationStatus === 'VERIFIED' ? now : null,
        coolingOffEndsAt,
        createdAt: now,
        updatedAt: now,
      };
      await col.insertOne(doc, { session });

      await appendPaymentAuditEvent(
        {
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          action: 'CREATOR_BANK_ACCOUNT_SET',
          resourceType: 'CreatorBankAccount',
          resourceId: doc.bankAccountId,
          payload: {
            version: nextVersion,
            ifsc: cleanIfsc,
            accountNumberMasked: masked,
            validationStatus: params.validationStatus,
            provider: params.validationProvider,
          },
        },
        session
      );

      createdDoc = doc;
    });
  } finally {
    await session.endSession();
  }

  if (!createdDoc) throw new Error('Failed to persist bank account');
  const d = createdDoc as Record<string, unknown>;
  return {
    bankAccountId: String(d.bankAccountId),
    creatorId: params.creatorId,
    version: Number(d.version),
    isActive: true,
    accountHolderName: holder,
    ifsc: cleanIfsc,
    accountNumberMasked: masked,
    validationStatus: params.validationStatus,
    validationProvider: params.validationProvider,
    validationProviderRef: params.validationProviderRef ?? null,
    pennyDropVerifiedAt: params.validationStatus === 'VERIFIED' ? now.toISOString() : null,
    coolingOffEndsAt: coolingOffEndsAt.toISOString(),
    coolingOffActive: now.getTime() < coolingOffEndsAt.getTime(),
  };
}

export async function applyBankAccountValidationResult(params: {
  creatorId: string;
  bankAccountId: string;
  expectedVersion: number;
  validationStatus: 'VERIFIED' | 'FAILED';
  validationProvider: string;
  validationProviderRef?: string | null;
  nowOverride?: Date;
}): Promise<{ applied: boolean; reason: string }> {
  const db = await getPaymentsMongoDb();
  const now = params.nowOverride ?? new Date();
  const updated = await db.collection('pay_creator_bank_accounts').findOneAndUpdate(
    {
      creatorId: params.creatorId,
      bankAccountId: params.bankAccountId,
      version: params.expectedVersion,
      isActive: true,
    },
    {
      $set: {
        validationStatus: params.validationStatus,
        validationProvider: params.validationProvider,
        validationProviderRef: params.validationProviderRef ?? null,
        pennyDropVerifiedAt: params.validationStatus === 'VERIFIED' ? now : null,
        updatedAt: now,
      },
    },
    { returnDocument: 'after' }
  );

  if (!updated) {
    return {
      applied: false,
      reason: 'Stale or inactive bank account version; verification result ignored.',
    };
  }

  await appendPaymentAuditEvent({
    actorId: 'system:bank-validation',
    actorRole: 'SYSTEM',
    action: 'CREATOR_BANK_VALIDATION_APPLIED',
    resourceType: 'CreatorBankAccount',
    resourceId: params.bankAccountId,
    payload: {
      creatorId: params.creatorId,
      version: params.expectedVersion,
      validationStatus: params.validationStatus,
      provider: params.validationProvider,
    },
  });

  return {
    applied: true,
    reason: `Bank account v${params.expectedVersion} marked ${params.validationStatus}.`,
  };
}

export async function evaluateAndReleaseBookingEarning(params: {
  bookingId: string;
  actorId: string;
  holdPeriodHours?: number;
  nowOverride?: Date;
}): Promise<{
  eligible: boolean;
  status: 'PENDING_HOLD' | 'RELEASED_TO_WALLET' | 'FROZEN' | 'SETTLED_VIA_ROUTE' | 'BLOCKED';
  reason: string;
  holdEndsAt?: string;
  ledgerEntryId?: string;
}> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const now = params.nowOverride ?? new Date();

  const booking = await db.collection('pay_bookings').findOne({ bookingId: params.bookingId });
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} not found`,
    });
  }

  const attempt = await db.collection('pay_payment_attempts').findOne({
    bookingId: params.bookingId,
    isActive: true,
  });
  const holdStatus = String(attempt?.holdOrSettlementStatus || 'NONE');

  if (!attempt || String(attempt.status) !== 'CAPTURED' || (holdStatus !== 'ROUTE_HELD' && holdStatus !== 'SETTLED_VIA_ROUTE')) {
    return {
      eligible: false,
      status: 'BLOCKED',
      reason:
        holdStatus === 'CAPTURED_NO_ROUTE'
          ? 'Payment received. Funds protection is pending (CAPTURED_NO_ROUTE).'
          : 'Verified funding hold is required before releasing creator earnings.',
    };
  }

  if (String(booking.status) !== 'COMPLETED') {
    return {
      eligible: false,
      status: 'BLOCKED',
      reason: `Booking must be COMPLETED before releasing earnings (current: ${String(booking.status)}).`,
    };
  }

  const snapshot = extractBookingDeliverySnapshot(booking as Record<string, unknown>);
  if (snapshot.requiresLiveLink) {
    const verif = await db.collection('pay_live_link_verifications').findOne({
      bookingId: params.bookingId,
      status: 'VERIFIED',
    });
    if (!verif) {
      return {
        eligible: false,
        status: 'BLOCKED',
        reason: 'Creator-published deal requires verified live post publication.',
      };
    }
  }

  const quote = extractReleaseQuotePaise(JSON.parse(String(booking.quoteSnapshotJson || '{}')));
  const completedAt = booking.completedAt ? new Date(booking.completedAt as Date | string) : now;
  const holdHours = Math.max(0, params.holdPeriodHours ?? 168);
  const holdEndsAt = new Date(completedAt.getTime() + holdHours * 3600_000);

  if (Boolean(booking.isFrozen)) {
    await db.collection('pay_creator_earnings').updateOne(
      { bookingId: params.bookingId },
      {
        $setOnInsert: {
          earningId: `earn_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          creatorId: String(booking.creatorId),
          brandId: String(booking.brandId),
          disbursementPath: holdStatus === 'SETTLED_VIA_ROUTE' ? 'RAZORPAY_ROUTE' : 'RAZORPAYX_WALLET',
          netPayoutPaise: toBsonInt64(quote.creatorNetPayoutPaise),
          creatorFeePaise: toBsonInt64(quote.creatorFeePaise),
          tdsPaise: toBsonInt64(quote.tdsPaise),
          holdStartsAt: completedAt,
          holdEndsAt,
          createdAt: now,
        },
        $set: { status: 'FROZEN', updatedAt: now },
      },
      { upsert: true }
    );
    return {
      eligible: false,
      status: 'FROZEN',
      reason: String(booking.freezeReason || 'Booking has an active dispute or payout freeze.'),
    };
  }

  // Single disbursement path: Route-settled bookings must NEVER also be paid out via RazorpayX wallet
  if (holdStatus === 'SETTLED_VIA_ROUTE') {
    await db.collection('pay_creator_earnings').updateOne(
      { bookingId: params.bookingId },
      {
        $setOnInsert: {
          earningId: `earn_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          creatorId: String(booking.creatorId),
          brandId: String(booking.brandId),
          netPayoutPaise: toBsonInt64(quote.creatorNetPayoutPaise),
          creatorFeePaise: toBsonInt64(quote.creatorFeePaise),
          tdsPaise: toBsonInt64(quote.tdsPaise),
          holdStartsAt: completedAt,
          holdEndsAt,
          createdAt: now,
        },
        $set: {
          disbursementPath: 'RAZORPAY_ROUTE',
          status: 'SETTLED_VIA_ROUTE',
          releasedAt: now,
          updatedAt: now,
        },
      },
      { upsert: true }
    );
    return {
      eligible: false,
      status: 'SETTLED_VIA_ROUTE',
      reason: 'Earning settled via Razorpay Route; RazorpayX wallet payout disabled for this booking.',
    };
  }

  if (now.getTime() < holdEndsAt.getTime()) {
    await db.collection('pay_creator_earnings').updateOne(
      { bookingId: params.bookingId },
      {
        $setOnInsert: {
          earningId: `earn_${crypto.randomUUID()}`,
          bookingId: params.bookingId,
          creatorId: String(booking.creatorId),
          brandId: String(booking.brandId),
          disbursementPath: 'RAZORPAYX_WALLET',
          netPayoutPaise: toBsonInt64(quote.creatorNetPayoutPaise),
          creatorFeePaise: toBsonInt64(quote.creatorFeePaise),
          tdsPaise: toBsonInt64(quote.tdsPaise),
          holdStartsAt: completedAt,
          holdEndsAt,
          createdAt: now,
        },
        $set: { status: 'PENDING_HOLD', updatedAt: now },
      },
      { upsert: true }
    );
    return {
      eligible: false,
      status: 'PENDING_HOLD',
      reason: 'Hold period has not elapsed yet.',
      holdEndsAt: holdEndsAt.toISOString(),
    };
  }

  const existingEarning = await db.collection('pay_creator_earnings').findOne({
    bookingId: params.bookingId,
  });
  if (existingEarning && String(existingEarning.status) === 'RELEASED_TO_WALLET') {
    return {
      eligible: true,
      status: 'RELEASED_TO_WALLET',
      reason: 'Earning already released to creator wallet.',
      ledgerEntryId: existingEarning.ledgerEntryId ? String(existingEarning.ledgerEntryId) : undefined,
    };
  }
  if (existingEarning && String(existingEarning.status) === 'SETTLED_VIA_ROUTE') {
    return {
      eligible: false,
      status: 'SETTLED_VIA_ROUTE',
      reason: 'Earning already settled via Razorpay Route.',
    };
  }

  const session = client.startSession();
  let ledgerEntryId = '';
  try {
    await session.withTransaction(async () => {
      const lines: LedgerLineInput[] = [
        {
          accountCode: 'ESCROW_HELD',
          ownerType: 'BRAND',
          ownerId: String(booking.brandId),
          direction: 'DEBIT',
          amountPaise: quote.brandTotalPayablePaise,
        },
        {
          accountCode: 'GST_PAYABLE',
          ownerType: 'PLATFORM',
          ownerId: 'platform',
          direction: 'CREDIT',
          amountPaise: quote.gstPaise,
        },
        {
          accountCode: 'CREATOR_WALLET',
          ownerType: 'CREATOR',
          ownerId: String(booking.creatorId),
          direction: 'CREDIT',
          amountPaise: quote.creatorNetPayoutPaise,
        },
      ];
      if (quote.platformRevenuePaise > BigInt(0)) {
        lines.push({
          accountCode: 'PLATFORM_REVENUE',
          ownerType: 'PLATFORM',
          ownerId: 'platform',
          direction: 'CREDIT',
          amountPaise: quote.platformRevenuePaise,
        });
      }
      if (quote.tdsPaise > BigInt(0)) {
        lines.push({
          accountCode: 'TDS_PAYABLE',
          ownerType: 'PLATFORM',
          ownerId: 'platform',
          direction: 'CREDIT',
          amountPaise: quote.tdsPaise,
        });
      }

      const posted = await postLedgerEntry(
        {
          idempotencyKey: `release:${params.bookingId}`,
          bookingId: params.bookingId,
          eventType: 'EARNING_RELEASED_TO_WALLET',
          actorId: params.actorId,
          actorRole: 'SYSTEM',
          reason: `Release net payout for completed booking ${params.bookingId}`,
          lines,
        },
        session
      );
      ledgerEntryId = posted.entryId;

      await db.collection('pay_creator_earnings').updateOne(
        { bookingId: params.bookingId },
        {
          $setOnInsert: {
            earningId: `earn_${crypto.randomUUID()}`,
            bookingId: params.bookingId,
            creatorId: String(booking.creatorId),
            brandId: String(booking.brandId),
            disbursementPath: 'RAZORPAYX_WALLET',
            netPayoutPaise: toBsonInt64(quote.creatorNetPayoutPaise),
            creatorFeePaise: toBsonInt64(quote.creatorFeePaise),
            tdsPaise: toBsonInt64(quote.tdsPaise),
            holdStartsAt: completedAt,
            holdEndsAt,
            createdAt: now,
          },
          $set: {
            status: 'RELEASED_TO_WALLET',
            releasedAt: now,
            ledgerEntryId: posted.entryId,
            updatedAt: now,
          },
        },
        { upsert: true, session }
      );

      await enqueueOutboxEvent(
        {
          eventType: 'CREATOR_EARNING_RELEASED',
          aggregateType: 'Booking',
          aggregateId: params.bookingId,
          payload: {
            bookingId: params.bookingId,
            creatorId: String(booking.creatorId),
            netPayoutPaise: quote.creatorNetPayoutPaise.toString(10),
            ledgerEntryId: posted.entryId,
          },
        },
        session
      );
    });
  } finally {
    await session.endSession();
  }

  return {
    eligible: true,
    status: 'RELEASED_TO_WALLET',
    reason: 'Earning released to creator wallet.',
    ledgerEntryId,
  };
}

export async function getCreatorWalletSummary(
  creatorId: string,
  nowOverride?: Date
): Promise<{
  availablePaise: string;
  pendingPaise: string;
  withdrawalPendingPaise: string;
  paidPaise: string;
  tdsWithheldPaise: string;
  kyc: CreatorKycView | null;
  bankAccount: CreatorBankView | null;
  withdrawals: WithdrawalRecordView[];
  ledgerLines: Array<{
    entryId: string;
    accountCode: string;
    direction: string;
    amountPaise: string;
    bookingId: string | null;
    createdAt: string;
  }>;
}> {
  const db = await getPaymentsMongoDb();
  const now = nowOverride ?? new Date();

  const [walletBal, pendingWithdrawBal, paidClearingBal, earnings, kycDoc, bankDoc, withdrawalDocs, lineDocs] =
    await Promise.all([
      getLedgerAccountBalance({ accountCode: 'CREATOR_WALLET', ownerType: 'CREATOR', ownerId: creatorId }),
      getLedgerAccountBalance({ accountCode: 'WITHDRAWAL_PENDING', ownerType: 'CREATOR', ownerId: creatorId }),
      getLedgerAccountBalance({ accountCode: 'PAYOUT_CLEARING', ownerType: 'CREATOR', ownerId: creatorId }),
      db.collection('pay_creator_earnings').find({ creatorId }).toArray(),
      db.collection('pay_creator_kyc').findOne({ creatorId }),
      db.collection('pay_creator_bank_accounts').findOne({ creatorId, isActive: true }),
      db.collection('pay_withdrawals').find({ creatorId }).sort({ createdAt: -1 }).limit(20).toArray(),
      db
        .collection('pay_ledger_lines')
        .find({ ownerType: 'CREATOR', ownerId: creatorId })
        .sort({ createdAt: -1 })
        .limit(30)
        .toArray(),
    ]);

  let pendingPaise = BigInt(0);
  let tdsWithheldPaise = BigInt(0);
  for (const e of earnings) {
    const st = String(e.status);
    if (st === 'PENDING_HOLD' || st === 'FROZEN') {
      pendingPaise += fromBsonInt64(e.netPayoutPaise);
    }
    tdsWithheldPaise += fromBsonInt64(e.tdsPaise);
  }

  return {
    availablePaise: walletBal.balancePaise.toString(10),
    pendingPaise: pendingPaise.toString(10),
    withdrawalPendingPaise: pendingWithdrawBal.balancePaise.toString(10),
    paidPaise: paidClearingBal.balancePaise.toString(10),
    tdsWithheldPaise: tdsWithheldPaise.toString(10),
    kyc: kycDoc
      ? {
          kycId: String(kycDoc.kycId),
          creatorId,
          panStatus: String(kycDoc.panStatus) as CreatorKycView['panStatus'],
          panMasked: kycDoc.panMasked ? String(kycDoc.panMasked) : null,
          panProvider: String(kycDoc.panProvider || 'UNCONFIGURED'),
          panProviderRef: kycDoc.panProviderRef ? String(kycDoc.panProviderRef) : null,
          panVerifiedAt: kycDoc.panVerifiedAt
            ? new Date(kycDoc.panVerifiedAt as Date | string).toISOString()
            : null,
          idProofAssetId: kycDoc.idProofAssetId ? String(kycDoc.idProofAssetId) : null,
        }
      : null,
    bankAccount: bankDoc
      ? {
          bankAccountId: String(bankDoc.bankAccountId),
          creatorId,
          version: Number(bankDoc.version),
          isActive: Boolean(bankDoc.isActive),
          accountHolderName: String(bankDoc.accountHolderName),
          ifsc: String(bankDoc.ifsc),
          accountNumberMasked: String(bankDoc.accountNumberMasked),
          validationStatus: String(bankDoc.validationStatus) as CreatorBankView['validationStatus'],
          validationProvider: String(bankDoc.validationProvider || 'UNCONFIGURED'),
          validationProviderRef: bankDoc.validationProviderRef
            ? String(bankDoc.validationProviderRef)
            : null,
          pennyDropVerifiedAt: bankDoc.pennyDropVerifiedAt
            ? new Date(bankDoc.pennyDropVerifiedAt as Date | string).toISOString()
            : null,
          coolingOffEndsAt: new Date(bankDoc.coolingOffEndsAt as Date | string).toISOString(),
          coolingOffActive:
            now.getTime() < new Date(bankDoc.coolingOffEndsAt as Date | string).getTime(),
        }
      : null,
    withdrawals: withdrawalDocs.map((w) => ({
      withdrawalId: String(w.withdrawalId),
      creatorId,
      bankAccountId: String(w.bankAccountId),
      bankAccountVersion: Number(w.bankAccountVersion),
      amountPaise: fromBsonInt64(w.amountPaise).toString(10),
      currency: String(w.currency || 'INR'),
      idempotencyKey: String(w.idempotencyKey),
      provider: String(w.provider || 'UNCONFIGURED'),
      providerPayoutId: w.providerPayoutId ? String(w.providerPayoutId) : null,
      status: String(w.status) as WithdrawalRecordView['status'],
      failureReason: w.failureReason ? String(w.failureReason) : null,
      requestedAt: new Date(w.requestedAt as Date | string).toISOString(),
      submittedAt: w.submittedAt ? new Date(w.submittedAt as Date | string).toISOString() : null,
      completedAt: w.completedAt ? new Date(w.completedAt as Date | string).toISOString() : null,
    })),
    ledgerLines: lineDocs.map((l) => ({
      entryId: String(l.entryId),
      accountCode: String(l.accountCode),
      direction: String(l.direction),
      amountPaise: fromBsonInt64(l.amountPaise).toString(10),
      bookingId: l.bookingId ? String(l.bookingId) : null,
      createdAt: new Date(l.createdAt as Date | string).toISOString(),
    })),
  };
}

export async function requestCreatorWithdrawal(params: {
  creatorId: string;
  amountPaise: bigint;
  idempotencyKey: string;
  stepUpVerifiedAt: Date;
  minWithdrawalPaise?: bigint;
  maxWithdrawalPaise?: bigint;
  provider?: string;
  nowOverride?: Date;
}): Promise<{ withdrawal: WithdrawalRecordView; idempotentReplay: boolean }> {
  const now = params.nowOverride ?? new Date();
  const minPaise = params.minWithdrawalPaise ?? BigInt(50000);
  const maxPaise = params.maxWithdrawalPaise ?? BigInt(50000000);

  if (params.amountPaise < minPaise || params.amountPaise > maxPaise) {
    throw new AppProblemError({
      status: 400,
      code: 'INVALID_WITHDRAWAL_AMOUNT',
      title: 'Invalid Withdrawal Amount',
      detail: `Withdrawal must be between ${minPaise.toString(10)} and ${maxPaise.toString(10)} paise.`,
    });
  }

  // Step-up authentication freshness check (max 15 minutes)
  if (now.getTime() - params.stepUpVerifiedAt.getTime() > 15 * 60 * 1000) {
    throw new AppProblemError({
      status: 403,
      code: 'STEP_UP_REQUIRED',
      title: 'Step-Up Authentication Required',
      detail: 'Complete step-up verification before initiating a payout withdrawal.',
    });
  }

  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();

  const existing = await db.collection('pay_withdrawals').findOne({
    idempotencyKey: params.idempotencyKey,
  });
  if (existing) {
    if (String(existing.creatorId) !== params.creatorId) {
      throw new AppProblemError({
        status: 403,
        code: 'BOOKING_FORBIDDEN',
        title: 'Forbidden',
        detail: 'Idempotency key belongs to another creator.',
      });
    }
    return {
      idempotentReplay: true,
      withdrawal: {
        withdrawalId: String(existing.withdrawalId),
        creatorId: String(existing.creatorId),
        bankAccountId: String(existing.bankAccountId),
        bankAccountVersion: Number(existing.bankAccountVersion),
        amountPaise: fromBsonInt64(existing.amountPaise).toString(10),
        currency: String(existing.currency || 'INR'),
        idempotencyKey: String(existing.idempotencyKey),
        provider: String(existing.provider || 'UNCONFIGURED'),
        providerPayoutId: existing.providerPayoutId ? String(existing.providerPayoutId) : null,
        status: String(existing.status) as WithdrawalRecordView['status'],
        failureReason: existing.failureReason ? String(existing.failureReason) : null,
        requestedAt: new Date(existing.requestedAt as Date | string).toISOString(),
        submittedAt: existing.submittedAt
          ? new Date(existing.submittedAt as Date | string).toISOString()
          : null,
        completedAt: existing.completedAt
          ? new Date(existing.completedAt as Date | string).toISOString()
          : null,
      },
    };
  }

  const [kyc, bank, frozenBooking] = await Promise.all([
    db.collection('pay_creator_kyc').findOne({ creatorId: params.creatorId }),
    db.collection('pay_creator_bank_accounts').findOne({ creatorId: params.creatorId, isActive: true }),
    db.collection('pay_bookings').findOne({ creatorId: params.creatorId, isFrozen: true }),
  ]);

  if (!kyc || String(kyc.panStatus) !== 'VERIFIED') {
    throw new AppProblemError({
      status: 403,
      code: 'KYC_NOT_VERIFIED',
      title: 'PAN KYC Required',
      detail: 'Complete PAN verification before requesting a withdrawal.',
    });
  }
  if (!bank || String(bank.validationStatus) !== 'VERIFIED') {
    throw new AppProblemError({
      status: 403,
      code: 'BANK_NOT_VERIFIED',
      title: 'Bank Verification Required',
      detail: 'Verify your bank account before requesting a withdrawal.',
    });
  }
  if (now.getTime() < new Date(bank.coolingOffEndsAt as Date | string).getTime()) {
    throw new AppProblemError({
      status: 409,
      code: 'BANK_COOLING_OFF_ACTIVE',
      title: 'Bank Cooling-Off Active',
      detail: 'Withdrawals are paused during the 24-hour cooling-off period after adding or changing a bank account.',
    });
  }
  if (frozenBooking) {
    throw new AppProblemError({
      status: 409,
      code: 'PAYOUT_FROZEN',
      title: 'Payouts Frozen',
      detail: 'Withdrawals are paused while a booking dispute or freeze is active.',
    });
  }

  const withdrawalId = `wd_${crypto.randomUUID()}`;
  const session = client.startSession();
  let createdWithdrawal: WithdrawalRecordView | null = null;

  try {
    await session.withTransaction(async () => {
      const walletAccountKey = `CREATOR_WALLET:CREATOR:${params.creatorId}:INR`;
      const walletAcc = await db.collection('pay_ledger_accounts').findOne(
        { accountKey: walletAccountKey },
        { session }
      );
      const currentBalance = walletAcc ? fromBsonInt64(walletAcc.balancePaise) : BigInt(0);
      if (currentBalance < params.amountPaise) {
        throw new AppProblemError({
          status: 409,
          code: 'INSUFFICIENT_WALLET_BALANCE',
          title: 'Insufficient Available Balance',
          detail: `Available wallet balance (${currentBalance.toString(10)} paise) is less than requested withdrawal.`,
        });
      }

      const reserve = await postLedgerEntry(
        {
          idempotencyKey: `wd_reserve:${withdrawalId}`,
          eventType: 'WITHDRAWAL_RESERVED',
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          reason: `Reserve funds for withdrawal ${withdrawalId}`,
          lines: [
            {
              accountCode: 'CREATOR_WALLET',
              ownerType: 'CREATOR',
              ownerId: params.creatorId,
              direction: 'DEBIT',
              amountPaise: params.amountPaise,
            },
            {
              accountCode: 'WITHDRAWAL_PENDING',
              ownerType: 'CREATOR',
              ownerId: params.creatorId,
              direction: 'CREDIT',
              amountPaise: params.amountPaise,
            },
          ],
        },
        session
      );

      const doc = {
        withdrawalId,
        creatorId: params.creatorId,
        bankAccountId: String(bank.bankAccountId),
        bankAccountVersion: Number(bank.version),
        amountPaise: toBsonInt64(params.amountPaise),
        currency: 'INR',
        idempotencyKey: params.idempotencyKey,
        provider: params.provider || 'UNCONFIGURED',
        providerPayoutId: null,
        status: 'QUEUED',
        failureReason: null,
        reserveLedgerEntryId: reserve.entryId,
        reversalLedgerEntryId: null,
        stepUpVerifiedAt: params.stepUpVerifiedAt,
        requestedAt: now,
        submittedAt: null,
        completedAt: null,
        version: 1,
        createdAt: now,
        updatedAt: now,
      };
      await db.collection('pay_withdrawals').insertOne(doc, { session });

      await enqueueOutboxEvent(
        {
          eventType: 'CREATOR_WITHDRAWAL_QUEUED',
          aggregateType: 'Withdrawal',
          aggregateId: withdrawalId,
          payload: {
            withdrawalId,
            creatorId: params.creatorId,
            amountPaise: params.amountPaise.toString(10),
            bankAccountId: String(bank.bankAccountId),
            bankAccountVersion: Number(bank.version),
          },
        },
        session
      );

      await appendPaymentAuditEvent(
        {
          actorId: params.creatorId,
          actorRole: 'CREATOR',
          action: 'WITHDRAWAL_REQUESTED',
          resourceType: 'Withdrawal',
          resourceId: withdrawalId,
          payload: {
            amountPaise: params.amountPaise.toString(10),
            bankAccountId: String(bank.bankAccountId),
            bankAccountVersion: Number(bank.version),
          },
        },
        session
      );

      createdWithdrawal = {
        withdrawalId,
        creatorId: params.creatorId,
        bankAccountId: String(bank.bankAccountId),
        bankAccountVersion: Number(bank.version),
        amountPaise: params.amountPaise.toString(10),
        currency: 'INR',
        idempotencyKey: params.idempotencyKey,
        provider: doc.provider,
        providerPayoutId: null,
        status: 'QUEUED',
        failureReason: null,
        requestedAt: now.toISOString(),
        submittedAt: null,
        completedAt: null,
      };
    });
  } finally {
    await session.endSession();
  }

  if (!createdWithdrawal) throw new Error('Withdrawal transaction produced no result');
  return { withdrawal: createdWithdrawal, idempotentReplay: false };
}

export async function markWithdrawalSubmittedOrTimeout(params: {
  withdrawalId: string;
  outcome: 'SUBMITTED' | 'PENDING' | 'TIMEOUT_UNKNOWN' | 'TERMINAL_FAILED';
  provider: string;
  providerPayoutId?: string | null;
  failureReason?: string;
}): Promise<{ status: WithdrawalRecordView['status']; reconId?: string }> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const now = new Date();

  const w = await db.collection('pay_withdrawals').findOne({ withdrawalId: params.withdrawalId });
  if (!w) {
    throw new AppProblemError({
      status: 404,
      code: 'WITHDRAWAL_NOT_FOUND',
      title: 'Withdrawal Not Found',
      detail: `Withdrawal ${params.withdrawalId} not found.`,
    });
  }

  if (params.outcome === 'TIMEOUT_UNKNOWN') {
    const reconId = `recon_${crypto.randomUUID()}`;
    await db.collection('pay_withdrawals').updateOne(
      { withdrawalId: params.withdrawalId, status: { $in: ['QUEUED', 'SUBMITTED', 'PENDING'] } },
      {
        $set: {
          status: 'RECONCILE_REQUIRED',
          provider: params.provider,
          failureReason: params.failureReason || 'Provider timeout — outcome unknown; reconcile before retrying',
          updatedAt: now,
        },
        $inc: { version: 1 },
      }
    );
    await db.collection('pay_reconciliation_items').insertOne({
      reconId,
      bookingId: null,
      attemptId: params.withdrawalId,
      orderId: null,
      paymentId: params.providerPayoutId ?? null,
      kind: 'PAYOUT_TIMEOUT_UNRESOLVED',
      severity: 'WARN',
      status: 'OPEN',
      expectedAmountPaise: w.amountPaise,
      actualAmountPaise: null,
      detail: `Withdrawal ${params.withdrawalId} timed out at provider; reconcile original attempt before retrying.`,
      createdAt: now,
      resolvedAt: null,
    });
    return { status: 'RECONCILE_REQUIRED', reconId };
  }

  if (params.outcome === 'TERMINAL_FAILED') {
    const session = client.startSession();
    try {
      await session.withTransaction(async () => {
        const current = await db.collection('pay_withdrawals').findOne(
          { withdrawalId: params.withdrawalId },
          { session }
        );
        if (!current || String(current.status) === 'FAILED' || String(current.status) === 'PAID') {
          return;
        }
        const amountPaise = fromBsonInt64(current.amountPaise);
        const rev = await postLedgerEntry(
          {
            idempotencyKey: `payout_failed:${params.withdrawalId}`,
            eventType: 'WITHDRAWAL_FAILED_REVERSED',
            actorId: 'SYSTEM',
            actorRole: 'SYSTEM',
            reason: params.failureReason || 'Confirmed terminal payout failure',
            lines: [
              {
                accountCode: 'WITHDRAWAL_PENDING',
                ownerType: 'CREATOR',
                ownerId: String(current.creatorId),
                direction: 'DEBIT',
                amountPaise,
              },
              {
                accountCode: 'CREATOR_WALLET',
                ownerType: 'CREATOR',
                ownerId: String(current.creatorId),
                direction: 'CREDIT',
                amountPaise,
              },
            ],
          },
          session
        );
        await db.collection('pay_withdrawals').updateOne(
          { withdrawalId: params.withdrawalId },
          {
            $set: {
              status: 'FAILED',
              provider: params.provider,
              providerPayoutId: params.providerPayoutId ?? current.providerPayoutId ?? null,
              failureReason: params.failureReason || 'Terminal failure',
              reversalLedgerEntryId: rev.entryId,
              completedAt: now,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { session }
        );
      });
    } finally {
      await session.endSession();
    }
    return { status: 'FAILED' };
  }

  const nextStatus = params.outcome === 'PENDING' ? 'PENDING' : 'SUBMITTED';
  await db.collection('pay_withdrawals').updateOne(
    { withdrawalId: params.withdrawalId, status: { $in: ['QUEUED', 'SUBMITTED'] } },
    {
      $set: {
        status: nextStatus,
        provider: params.provider,
        providerPayoutId: params.providerPayoutId ?? w.providerPayoutId ?? null,
        submittedAt: w.submittedAt ?? now,
        updatedAt: now,
      },
      $inc: { version: 1 },
    }
  );
  return { status: nextStatus };
}

export async function processPayoutWebhook(params: {
  eventId: string;
  provider: string;
  eventType: 'payout.processed' | 'payout.reversed' | 'payout.rejected' | 'payout.failed';
  payoutId?: string | null;
  withdrawalId?: string | null;
  amountPaise?: bigint | null;
  failureReason?: string;
  payloadHash: string;
}): Promise<{
  outcome: 'PROCESSED' | 'DUPLICATE_IGNORED' | 'RECONCILIATION_REQUIRED';
  withdrawalStatus?: WithdrawalRecordView['status'];
}> {
  const client = await getPaymentsMongoClient();
  const db = await getPaymentsMongoDb();
  const now = new Date();

  const existingEvent = await db.collection('pay_payout_webhook_events').findOne({
    eventId: params.eventId,
  });
  if (existingEvent) {
    return { outcome: 'DUPLICATE_IGNORED' };
  }

  const withdrawal = await db.collection('pay_withdrawals').findOne(
    params.withdrawalId
      ? { withdrawalId: params.withdrawalId }
      : { providerPayoutId: params.payoutId }
  );

  if (!withdrawal) {
    await db.collection('pay_payout_webhook_events').insertOne({
      eventId: params.eventId,
      provider: params.provider,
      eventType: params.eventType,
      payoutId: params.payoutId ?? null,
      withdrawalId: params.withdrawalId ?? null,
      status: 'RECONCILIATION_REQUIRED',
      payloadHash: params.payloadHash,
      processedAt: now,
      createdAt: now,
    });
    await db.collection('pay_reconciliation_items').insertOne({
      reconId: `recon_${crypto.randomUUID()}`,
      bookingId: null,
      attemptId: params.withdrawalId ?? null,
      orderId: null,
      paymentId: params.payoutId ?? null,
      kind: 'UNMATCHED_PAYOUT_WEBHOOK',
      severity: 'WARN',
      status: 'OPEN',
      expectedAmountPaise: null,
      actualAmountPaise: params.amountPaise ? toBsonInt64(params.amountPaise) : null,
      detail: `Received ${params.eventType} for unknown withdrawal/payout.`,
      createdAt: now,
      resolvedAt: null,
    });
    return { outcome: 'RECONCILIATION_REQUIRED' };
  }

  const expectedAmount = fromBsonInt64(withdrawal.amountPaise);
  if (params.amountPaise && params.amountPaise !== expectedAmount) {
    await db.collection('pay_payout_webhook_events').insertOne({
      eventId: params.eventId,
      provider: params.provider,
      eventType: params.eventType,
      payoutId: params.payoutId ?? null,
      withdrawalId: String(withdrawal.withdrawalId),
      status: 'RECONCILIATION_REQUIRED',
      payloadHash: params.payloadHash,
      processedAt: now,
      createdAt: now,
    });
    await db.collection('pay_reconciliation_items').insertOne({
      reconId: `recon_${crypto.randomUUID()}`,
      bookingId: null,
      attemptId: String(withdrawal.withdrawalId),
      orderId: null,
      paymentId: params.payoutId ?? null,
      kind: 'PAYOUT_AMOUNT_MISMATCH',
      severity: 'CRITICAL',
      status: 'OPEN',
      expectedAmountPaise: toBsonInt64(expectedAmount),
      actualAmountPaise: toBsonInt64(params.amountPaise),
      detail: `Payout webhook amount mismatch for ${String(withdrawal.withdrawalId)}.`,
      createdAt: now,
      resolvedAt: null,
    });
    return { outcome: 'RECONCILIATION_REQUIRED' };
  }

  const session = client.startSession();
  let finalStatus: WithdrawalRecordView['status'] = String(withdrawal.status) as WithdrawalRecordView['status'];
  try {
    await session.withTransaction(async () => {
      await db.collection('pay_payout_webhook_events').insertOne(
        {
          eventId: params.eventId,
          provider: params.provider,
          eventType: params.eventType,
          payoutId: params.payoutId ?? null,
          withdrawalId: String(withdrawal.withdrawalId),
          status: 'PROCESSED',
          payloadHash: params.payloadHash,
          processedAt: now,
          createdAt: now,
        },
        { session }
      );

      const cur = await db.collection('pay_withdrawals').findOne(
        { withdrawalId: String(withdrawal.withdrawalId) },
        { session }
      );
      if (!cur) return;
      const curStatus = String(cur.status);

      if (params.eventType === 'payout.processed') {
        if (curStatus === 'PAID') {
          finalStatus = 'PAID';
          return;
        }
        await postLedgerEntry(
          {
            idempotencyKey: `payout_paid:${String(cur.withdrawalId)}`,
            eventType: 'WITHDRAWAL_PAID',
            actorId: 'SYSTEM_WEBHOOK',
            actorRole: 'SYSTEM',
            reason: `Confirmed payout ${String(cur.withdrawalId)}`,
            lines: [
              {
                accountCode: 'WITHDRAWAL_PENDING',
                ownerType: 'CREATOR',
                ownerId: String(cur.creatorId),
                direction: 'DEBIT',
                amountPaise: expectedAmount,
              },
              {
                accountCode: 'PAYOUT_CLEARING',
                ownerType: 'CREATOR',
                ownerId: String(cur.creatorId),
                direction: 'CREDIT',
                amountPaise: expectedAmount,
              },
            ],
          },
          session
        );
        await db.collection('pay_withdrawals').updateOne(
          { withdrawalId: String(cur.withdrawalId) },
          {
            $set: {
              status: 'PAID',
              providerPayoutId: params.payoutId ?? cur.providerPayoutId ?? null,
              completedAt: now,
              updatedAt: now,
            },
            $inc: { version: 1 },
          },
          { session }
        );
        finalStatus = 'PAID';
        return;
      }

      // Terminal failure / reversal -> restore reserved funds exactly once
      if (curStatus === 'FAILED' || curStatus === 'PAID') {
        finalStatus = curStatus as WithdrawalRecordView['status'];
        return;
      }

      const rev = await postLedgerEntry(
        {
          idempotencyKey: `payout_failed:${String(cur.withdrawalId)}`,
          eventType: 'WITHDRAWAL_FAILED_REVERSED',
          actorId: 'SYSTEM_WEBHOOK',
          actorRole: 'SYSTEM',
          reason: params.failureReason || `Webhook ${params.eventType}`,
          lines: [
            {
              accountCode: 'WITHDRAWAL_PENDING',
              ownerType: 'CREATOR',
              ownerId: String(cur.creatorId),
              direction: 'DEBIT',
              amountPaise: expectedAmount,
            },
            {
              accountCode: 'CREATOR_WALLET',
              ownerType: 'CREATOR',
              ownerId: String(cur.creatorId),
              direction: 'CREDIT',
              amountPaise: expectedAmount,
            },
          ],
        },
        session
      );
      await db.collection('pay_withdrawals').updateOne(
        { withdrawalId: String(cur.withdrawalId) },
        {
          $set: {
            status: 'FAILED',
            providerPayoutId: params.payoutId ?? cur.providerPayoutId ?? null,
            failureReason: params.failureReason || params.eventType,
            reversalLedgerEntryId: rev.entryId,
            completedAt: now,
            updatedAt: now,
          },
          $inc: { version: 1 },
        },
        { session }
      );
      finalStatus = 'FAILED';
    });
  } finally {
    await session.endSession();
  }

  return { outcome: 'PROCESSED', withdrawalStatus: finalStatus };
}
