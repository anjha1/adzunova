import crypto from 'node:crypto';
import type { MongoClient } from 'mongodb';
import { hasPermission } from '../auth/rbac';
import type {
  AuditLogQueryItem,
  BookingDetailRecord,
  BookingDirectoryItem,
  BrandDetailRecord,
  BrandDirectoryItem,
  CreatorDetailRecord,
  CreatorDirectoryItem,
  DashboardSummary,
  DisputeDetailRecord,
  DisputeQueueItem,
  FinanceApprovalRecord,
  GlobalSearchResultItem,
  LedgerEntryRecord,
  OpsStore,
  PaymentDetailRecord,
  PaymentDirectoryItem,
  ReceiptDocumentRecord,
  ReconciliationItemRecord,
  StaffDirectoryResponse,
  SupportTicketDetail,
  SupportTicketItem,
  SystemHealthProbe,
  VerificationCaseDetail,
  VerificationQueueItem,
  VerificationQueueView,
  VerificationReviewState,
} from '../domain/ops-store';
import {
  deriveFinanceHandoffState,
  redactAuditMetadata,
  resolveAuditTargetHref,
} from '../domain/phase8-helpers';
import { deriveBookingBlockerSummary, parseQuotePaise } from '../domain/booking-helpers';
import {
  buildBrandVerificationSignals,
  buildCreatorVerificationSignals,
  computeVerificationTransition,
  deriveInitialBrandReviewState,
  deriveInitialCreatorReviewState,
  deriveNextActionLabel,
  type VerificationCaseStateRecord,
} from '../domain/verification-helpers';
import type { StaffAccount, StaffAuditLogRecord, StaffInvitation } from '../domain/staff-store';
import { maskEmail } from '../notifications/email-otp-service';
import { maskTaxId } from './memory-ops-store';

export class MongoOpsStore implements OpsStore {
  private readonly identityDb;
  private readonly paymentsDb;
  private readonly adminDb;
  private readonly creatorDb;

  constructor(
    client: MongoClient,
    opts?: {
      identityDbName?: string;
      paymentsDbName?: string;
      adminDbName?: string;
      creatorDbName?: string;
    }
  ) {
    this.identityDb = client.db(opts?.identityDbName || 'adzunova_identity');
    this.paymentsDb = client.db(opts?.paymentsDbName || 'adzunova_payments');
    this.adminDb = client.db(opts?.adminDbName || 'adzunova_admin');
    this.creatorDb = client.db(opts?.creatorDbName || 'adzunova');
  }

  private async appendAdminAudit(entry: {
    actorStaffId?: string | null;
    action: string;
    targetType: string;
    targetId: string;
    reason?: string | null;
    metadata?: Record<string, unknown>;
  }) {
    const last = await this.adminDb
      .collection<StaffAuditLogRecord>('staff_audit_logs')
      .find()
      .sort({ seq: -1 })
      .limit(1)
      .toArray();
    const seq = last.length > 0 ? last[0].seq + 1 : 1;
    const prevHash = last.length > 0 ? last[0].entryHash : '0'.repeat(64);
    const createdAt = new Date();
    const id = crypto.randomUUID();
    const payload = JSON.stringify({
      seq,
      id,
      actorStaffId: entry.actorStaffId ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? {},
      prevHash,
      createdAt: createdAt.toISOString(),
    });
    const entryHash = crypto.createHash('sha256').update(payload).digest('hex');
    await this.adminDb.collection('staff_audit_logs').insertOne({
      ...entry,
      id,
      seq,
      prevHash,
      entryHash,
      createdAt,
    });
  }

  async getDashboardSummary(role: string): Promise<DashboardSummary> {
    const canBrands = hasPermission(role, 'brands:read');
    const canCreators = hasPermission(role, 'creators:read');
    const canStaff = hasPermission(role, 'staff:read');
    const canDisputes = hasPermission(role, 'disputes:read');
    const canAudit = hasPermission(role, 'audit:read');

    const now = new Date();

    const [
      pendingBrandReviews,
      pendingCreatorVerifications,
      pendingStaffInvitations,
      openApprovalRequests,
      openDisputes,
      recentLogs,
    ] = await Promise.all([
      canBrands
        ? this.identityDb
            .collection('brand_profiles')
            .countDocuments({ $or: [{ verificationStatus: 'PENDING' }, { verificationStatus: { $exists: false } }] })
        : Promise.resolve(null),
      canCreators
        ? this.identityDb
            .collection('creator_profiles')
            .countDocuments({ profileStatus: { $ne: 'VERIFIED' } })
        : Promise.resolve(null),
      canStaff
        ? this.adminDb
            .collection('staff_invitations')
            .countDocuments({ usedAt: null, expiresAt: { $gt: now } })
        : Promise.resolve(null),
      canStaff
        ? this.adminDb.collection('staff_invitations').countDocuments({
            usedAt: null,
            expiresAt: { $gt: now },
            requiresDualApproval: true,
            approvedBy: null,
          })
        : Promise.resolve(null),
      canDisputes
        ? this.paymentsDb
            .collection('pay_disputes')
            .countDocuments({ status: { $in: ['OPEN', 'UNDER_REVIEW', 'FREEZE_ACTIVE'] } })
        : Promise.resolve(null),
      canAudit
        ? this.adminDb
            .collection<StaffAuditLogRecord>('staff_audit_logs')
            .find({})
            .sort({ seq: -1 })
            .limit(12)
            .toArray()
        : Promise.resolve([]),
    ]);

    return {
      counts: {
        pendingBrandReviews,
        pendingCreatorVerifications,
        pendingStaffInvitations,
        openApprovalRequests,
        openDisputes,
      },
      recentActivity: recentLogs.map((l) => ({
        id: l.id,
        action: l.action,
        targetType: l.targetType,
        targetId: l.targetId,
        actorStaffId: l.actorStaffId,
        reason: l.reason,
        createdAt:
          l.createdAt instanceof Date
            ? l.createdAt.toISOString()
            : new Date(l.createdAt).toISOString(),
        href:
          l.targetType === 'brand_profile'
            ? `/brands/${l.targetId}`
            : l.targetType === 'creator_profile'
              ? `/creators/${l.targetId}`
              : l.targetType === 'staff_account'
                ? `/staff/${l.targetId}`
                : undefined,
      })),
      dataSourceStatus: {
        identityDb: 'OK',
        paymentsDb: 'OK',
        adminDb: 'OK',
      },
    };
  }

  async globalSearch(query: string, role: string): Promise<GlobalSearchResultItem[]> {
    const q = query.trim();
    if (!q) return [];
    const regex = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    const results: GlobalSearchResultItem[] = [];

    if (hasPermission(role, 'brands:read')) {
      const brands = await this.identityDb
        .collection('brand_profiles')
        .find({
          $or: [{ companyName: regex }, { brandName: regex }, { website: regex }, { userId: regex }],
        })
        .limit(5)
        .toArray();
      for (const b of brands) {
        results.push({
          entityType: 'BRAND',
          id: String(b.userId),
          title: String(b.companyName || 'Brand'),
          subtitle: String(b.website || b.industry || ''),
          status: String(b.verificationStatus || 'PENDING'),
          href: `/brands/${b.userId}`,
        });
      }
    }

    if (hasPermission(role, 'creators:read')) {
      const creators = await this.identityDb
        .collection('creator_profiles')
        .find({
          $or: [{ displayName: regex }, { userId: regex }, { category: regex }],
        })
        .limit(5)
        .toArray();
      for (const c of creators) {
        results.push({
          entityType: 'CREATOR',
          id: String(c.userId),
          title: String(c.displayName || 'Creator'),
          subtitle: String(c.category || ''),
          status: String(c.profileStatus || 'DRAFT'),
          href: `/creators/${c.userId}`,
        });
      }
    }

    if (hasPermission(role, 'staff:read')) {
      const staff = await this.adminDb
        .collection<StaffAccount>('staff_accounts')
        .find({
          $or: [{ displayName: regex }, { email: regex }, { id: regex }],
        })
        .limit(5)
        .toArray();
      for (const s of staff) {
        results.push({
          entityType: 'STAFF',
          id: s.id,
          title: s.displayName,
          subtitle: `${s.primaryRole} · ${maskEmail(s.email)}`,
          status: s.status,
          href: `/staff/${s.id}`,
        });
      }
    }

    return results.slice(0, 15);
  }

  async listBrands(params: {
    q?: string;
    accountStatus?: string;
    verificationStatus?: string;
    emailVerified?: string;
    onboarding?: string;
    sort?: string;
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ companyName: regex }, { brandName: regex }, { website: regex }, { userId: regex }];
    }
    if (params.verificationStatus) {
      filter.verificationStatus = params.verificationStatus;
    }
    if (params.onboarding === 'completed') filter.onboardingCompleted = true;
    if (params.onboarding === 'incomplete') filter.onboardingCompleted = false;

    const brandDocs = await this.identityDb
      .collection('brand_profiles')
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    const userIds = brandDocs.map((b) => String(b.userId));
    const users = await this.identityDb
      .collection('users')
      .find({ $or: [{ _id: { $in: userIds as never[] } }, { id: { $in: userIds } }] })
      .toArray();
    const userMap = new Map<string, Record<string, unknown>>();
    for (const u of users) {
      userMap.set(String(u._id || u.id), u);
    }

    const mapped: BrandDirectoryItem[] = [];
    for (const b of brandDocs) {
      const u = userMap.get(String(b.userId));
      const accountStatus = String(u?.status || 'ACTIVE');
      const emailVerified = Boolean(u?.emailVerified);
      if (params.accountStatus && accountStatus !== params.accountStatus) continue;
      if (params.emailVerified === 'true' && !emailVerified) continue;
      if (params.emailVerified === 'false' && emailVerified) continue;

      const verStatus = String(b.verificationStatus || 'PENDING');
      mapped.push({
        userId: String(b.userId),
        companyName: String(b.companyName || 'Unnamed Brand'),
        brandName: b.brandName ? String(b.brandName) : null,
        website: b.website ? String(b.website) : null,
        industry: String(b.industry || 'Not specified'),
        accountType: String(b.accountType || b.businessType || 'BRAND'),
        accountStatus,
        companyEmailVerified: emailVerified,
        onboardingCompleted: Boolean(b.onboardingCompleted),
        verificationStatus: verStatus,
        createdAt: b.createdAt ? new Date(String(b.createdAt)).toISOString() : new Date().toISOString(),
        updatedAt: b.updatedAt ? new Date(String(b.updatedAt)).toISOString() : new Date().toISOString(),
        nextAction: verStatus === 'PENDING' ? 'Review verification' : null,
      });
    }

    const total = mapped.length;
    const offset = (params.page - 1) * params.limit;
    return { items: mapped.slice(offset, offset + params.limit), total, page: params.page, limit: params.limit };
  }

  async getBrandDetail(userId: string): Promise<BrandDetailRecord | null> {
    const b = await this.identityDb.collection('brand_profiles').findOne({ userId });
    if (!b) return null;

    const [u, bookings, attempts, refunds, auditLogs] = await Promise.all([
      this.identityDb.collection('users').findOne({ $or: [{ _id: userId as never }, { id: userId }] }),
      this.paymentsDb
        .collection('pay_bookings')
        .find({ brandId: userId })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
      this.paymentsDb.collection('pay_payment_attempts').find({ brandId: userId }).toArray(),
      this.paymentsDb.collection('pay_refunds').find({ brandId: userId }).toArray(),
      this.adminDb
        .collection<StaffAuditLogRecord>('staff_audit_logs')
        .find({ targetId: userId })
        .sort({ seq: -1 })
        .limit(20)
        .toArray(),
    ]);

    let capturedTotal = 0n;
    let capturedCount = 0;
    for (const a of attempts) {
      if (a.status === 'CAPTURED') {
        capturedCount += 1;
        capturedTotal += BigInt(String(a.amountPaise ?? a.authorizedAmountPaise ?? '0'));
      }
    }

    const verStatus = String(b.verificationStatus || 'PENDING');

    return {
      overview: {
        userId: String(b.userId),
        companyName: String(b.companyName || 'Unnamed Brand'),
        brandName: b.brandName ? String(b.brandName) : null,
        website: b.website ? String(b.website) : null,
        industry: String(b.industry || 'Not specified'),
        accountType: String(b.accountType || b.businessType || 'BRAND'),
        accountStatus: String(u?.status || 'ACTIVE'),
        companyEmailVerified: Boolean(u?.emailVerified),
        onboardingCompleted: Boolean(b.onboardingCompleted),
        verificationStatus: verStatus,
        createdAt: b.createdAt ? new Date(String(b.createdAt)).toISOString() : new Date().toISOString(),
        updatedAt: b.updatedAt ? new Date(String(b.updatedAt)).toISOString() : new Date().toISOString(),
        nextAction: verStatus === 'PENDING' ? 'Review verification' : null,
        contactName: String(b.contactName || u?.displayName || 'Not provided'),
        country: String(b.country || 'Not provided'),
        companySize: b.companySize ? String(b.companySize) : null,
        maskedContactEmail: maskEmail(String(u?.email || b.billingContact?.email || 'unknown@unknown')),
        maskedPan: maskTaxId(b.pan ? String(b.pan) : null),
        maskedGstin: maskTaxId(b.gstin ? String(b.gstin) : null),
        maskedCin: maskTaxId(b.cin ? String(b.cin) : null),
      },
      bookings: bookings.map((bk) => ({
        bookingId: String(bk.bookingId || bk._id),
        title: String(bk.title || bk.deliverableTitle || 'Campaign Booking'),
        status: String(bk.status || 'UNKNOWN'),
        totalPayablePaise: String(bk.quote?.brandTotalPayablePaise ?? bk.totalPayablePaise ?? '0'),
        createdAt: bk.createdAt ? new Date(String(bk.createdAt)).toISOString() : new Date().toISOString(),
      })),
      financeSummary: {
        totalBookings: bookings.length,
        capturedCount,
        capturedTotalPaise: capturedTotal.toString(),
        refundCount: refunds.length,
      },
      activity: auditLogs.map((l) => ({
        id: l.id,
        action: l.action,
        actorStaffId: l.actorStaffId,
        reason: l.reason,
        createdAt:
          l.createdAt instanceof Date
            ? l.createdAt.toISOString()
            : new Date(l.createdAt).toISOString(),
      })),
    };
  }

  async revealBrandSensitiveField(
    userId: string,
    field: 'pan' | 'gstin' | 'cin' | 'contactEmail'
  ): Promise<string | null> {
    const b = await this.identityDb.collection('brand_profiles').findOne({ userId });
    if (!b) return null;
    if (field === 'contactEmail') {
      const u = await this.identityDb
        .collection('users')
        .findOne({ $or: [{ _id: userId as never }, { id: userId }] });
      return u?.email ? String(u.email) : b.billingContact?.email ? String(b.billingContact.email) : null;
    }
    return b[field] ? String(b[field]) : null;
  }

  async applyBrandAction(input: {
    userId: string;
    action: 'REQUEST_INFO' | 'ADD_NOTE' | 'APPROVE_VERIFICATION' | 'RESTRICT' | 'SUSPEND' | 'REINSTATE';
    expectedCurrentStatus?: string;
    reason: string;
    actorStaffId: string;
  }) {
    const b = await this.identityDb.collection('brand_profiles').findOne({ userId: input.userId });
    if (!b) return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Brand not found.' };

    const u = await this.identityDb
      .collection('users')
      .findOne({ $or: [{ _id: input.userId as never }, { id: input.userId }] });
    const currentStatus = String(u?.status || 'ACTIVE');

    if (input.expectedCurrentStatus && currentStatus !== input.expectedCurrentStatus) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Brand status changed to ${currentStatus}. Refresh before retrying.`,
      };
    }

    let nextAccountStatus = currentStatus;
    let nextVerStatus = String(b.verificationStatus || 'PENDING');

    if (input.action === 'APPROVE_VERIFICATION') nextVerStatus = 'VERIFIED';
    else if (input.action === 'REQUEST_INFO') nextVerStatus = 'PENDING';
    else if (input.action === 'RESTRICT') {
      nextAccountStatus = 'RESTRICTED_WORK_EMAIL_REQUIRED';
      nextVerStatus = 'RESTRICTED';
    } else if (input.action === 'SUSPEND') {
      nextAccountStatus = 'SUSPENDED';
      nextVerStatus = 'SUSPENDED';
    } else if (input.action === 'REINSTATE') {
      nextAccountStatus = 'ACTIVE';
      if (nextVerStatus === 'SUSPENDED' || nextVerStatus === 'RESTRICTED') {
        nextVerStatus = 'PENDING';
      }
    }

    const now = new Date();
    await this.identityDb
      .collection('brand_profiles')
      .updateOne({ userId: input.userId }, { $set: { verificationStatus: nextVerStatus, updatedAt: now } });

    if (nextAccountStatus !== currentStatus) {
      await this.identityDb
        .collection('users')
        .updateOne(
          { $or: [{ _id: input.userId as never }, { id: input.userId }] },
          { $set: { status: nextAccountStatus, updatedAt: now } }
        );
    }

    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `BRAND_${input.action}`,
      targetType: 'brand_profile',
      targetId: input.userId,
      reason: input.reason,
      metadata: {
        beforeStatus: currentStatus,
        afterStatus: nextAccountStatus,
        afterVerification: nextVerStatus,
      },
    });

    return { ok: true as const, newStatus: nextAccountStatus };
  }

  async listCreators(params: {
    q?: string;
    accountStatus?: string;
    profileStatus?: string;
    category?: string;
    platform?: string;
    sort?: string;
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ displayName: regex }, { userId: regex }, { category: regex }];
    }
    if (params.profileStatus) filter.profileStatus = params.profileStatus;
    if (params.category) filter.category = params.category;

    const creatorDocs = await this.identityDb
      .collection('creator_profiles')
      .find(filter)
      .sort({ createdAt: -1 })
      .toArray();

    const userIds = creatorDocs.map((c) => String(c.userId));
    const [users, publicProfiles, socialDocs, bookings] = await Promise.all([
      this.identityDb
        .collection('users')
        .find({ $or: [{ _id: { $in: userIds as never[] } }, { id: { $in: userIds } }] })
        .toArray(),
      this.creatorDb.collection('public_profiles').find({ creatorId: { $in: userIds } }).toArray(),
      this.creatorDb.collection('social_accounts').find({ creator_id: { $in: userIds } }).toArray(),
      this.paymentsDb
        .collection('pay_bookings')
        .find({ creatorId: { $in: userIds }, status: { $nin: ['COMPLETED', 'CANCELLED', 'REFUNDED', 'EXPIRED'] } })
        .toArray(),
    ]);

    const userMap = new Map<string, Record<string, unknown>>();
    for (const u of users) userMap.set(String(u._id || u.id), u);
    const pubMap = new Map<string, Record<string, unknown>>();
    for (const p of publicProfiles) pubMap.set(String(p.creatorId), p);
    const socialMap = new Map<string, Array<Record<string, unknown>>>();
    for (const s of socialDocs) {
      const cid = String(s.creator_id || '');
      if (!cid) continue;
      const list = socialMap.get(cid) ?? [];
      list.push(s as Record<string, unknown>);
      socialMap.set(cid, list);
    }
    const activeBookingCounts = new Map<string, number>();
    for (const b of bookings) {
      const cid = String(b.creatorId);
      activeBookingCounts.set(cid, (activeBookingCounts.get(cid) ?? 0) + 1);
    }

    const mapped: CreatorDirectoryItem[] = [];
    for (const c of creatorDocs) {
      const cid = String(c.userId);
      const u = userMap.get(cid);
      const pub = pubMap.get(cid);
      const accountStatus = String(u?.status || 'ACTIVE');
      if (params.accountStatus && accountStatus !== params.accountStatus) continue;

      const linkedSocials = socialMap.get(cid) ?? [];
      const legacyPlatforms = Object.keys((c.socialLinks as Record<string, string>) || {});
      const platforms =
        linkedSocials.length > 0
          ? [...new Set(linkedSocials.map((s) => String(s.provider || '').toUpperCase()).filter(Boolean))]
          : legacyPlatforms;
      if (
        params.platform &&
        !platforms.some((p) => p.toLowerCase() === params.platform?.toLowerCase())
      ) {
        continue;
      }

      const latestSocialSync = linkedSocials
        .map((s) => (s.last_synced_at ? new Date(String(s.last_synced_at)).getTime() : 0))
        .reduce((max, t) => (t > max ? t : max), 0);
      const lastSyncAt =
        latestSocialSync > 0
          ? new Date(latestSocialSync).toISOString()
          : pub?.updatedAt
          ? new Date(String(pub.updatedAt)).toISOString()
          : null;

      mapped.push({
        userId: cid,
        displayName: String(c.displayName || 'Creator'),
        handle: pub?.slug ? String(pub.slug) : null,
        category: String(c.category || 'Creator'),
        country: String(c.country || 'Not provided'),
        accountStatus,
        profileStatus: String(c.profileStatus || 'DRAFT'),
        storefrontVisibility: pub ? String(pub.visibility || 'PUBLIC') : null,
        connectedPlatforms: platforms,
        lastSyncAt,
        activeBookingsCount: activeBookingCounts.get(cid) ?? 0,
        createdAt: c.createdAt ? new Date(String(c.createdAt)).toISOString() : new Date().toISOString(),
      });
    }

    const total = mapped.length;
    const offset = (params.page - 1) * params.limit;
    return { items: mapped.slice(offset, offset + params.limit), total, page: params.page, limit: params.limit };
  }

  async getCreatorDetail(userId: string): Promise<CreatorDetailRecord | null> {
    const c = await this.identityDb.collection('creator_profiles').findOne({ userId });
    if (!c) return null;

    const u = await this.identityDb
      .collection('users')
      .findOne({ $or: [{ _id: userId as never }, { id: userId }] });

    const ownershipIds = [
      ...new Set(
        [
          userId,
          u?._id ? String(u._id) : null,
          u?.id ? String(u.id) : null,
          c.legacyUserId ? String(c.legacyUserId) : null,
        ].filter(Boolean) as string[]
      ),
    ];

    let socialAccountsStatus: 'OK' | 'UNAVAILABLE' = 'OK';
    let storefrontStatus: 'OK' | 'UNAVAILABLE' = 'OK';

    const [socialResult, storefrontResult, bookings, kyc, auditLogs] = await Promise.all([
      (async () => {
        try {
          let docs = await this.creatorDb
            .collection('social_accounts')
            .find({ creator_id: { $in: ownershipIds } })
            .toArray();
          if (docs.length === 0 && u?.email) {
            const legacyEmail = String(u.email).trim().toLowerCase();
            if (legacyEmail) {
              docs = await this.creatorDb
                .collection('social_accounts')
                .find({
                  creator_email: legacyEmail,
                  $or: [{ creator_id: { $exists: false } }, { creator_id: null }, { creator_id: { $in: ownershipIds } }],
                })
                .toArray();
            }
          }
          return docs;
        } catch {
          socialAccountsStatus = 'UNAVAILABLE';
          return [];
        }
      })(),
      (async () => {
        try {
          const [pub, pkgs, rateCards, availCount] = await Promise.all([
            this.creatorDb.collection('public_profiles').findOne({ creatorId: { $in: ownershipIds } }),
            this.creatorDb
              .collection('creator_packages')
              .find({ creatorId: { $in: ownershipIds }, deletedAt: null })
              .toArray(),
            this.creatorDb
              .collection('rate_card_items')
              .find({ creatorId: { $in: ownershipIds }, deletedAt: null })
              .sort({ sortOrder: 1, createdAt: -1 })
              .toArray(),
            this.creatorDb
              .collection('creator_availability')
              .countDocuments({ creatorId: { $in: ownershipIds } }),
          ]);
          return { pub, pkgs, rateCards, availCount };
        } catch {
          storefrontStatus = 'UNAVAILABLE';
          return { pub: null, pkgs: [], rateCards: [], availCount: 0 };
        }
      })(),
      this.paymentsDb
        .collection('pay_bookings')
        .find({ creatorId: { $in: ownershipIds } })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
      this.paymentsDb.collection('pay_creator_kyc').findOne({ creatorId: { $in: ownershipIds } }),
      this.adminDb
        .collection<StaffAuditLogRecord>('staff_audit_logs')
        .find({ targetId: { $in: ownershipIds } })
        .sort({ seq: -1 })
        .limit(20)
        .toArray(),
    ]);

    const { pub, pkgs, rateCards, availCount } = storefrontResult;
    const socialLinks = (c.socialLinks as Record<string, string>) || {};

    const socialAccounts: CreatorDetailRecord['socialAccounts'] =
      socialResult.length > 0
        ? socialResult.map((a) => {
            const caps = (a.capabilities as Record<string, unknown> | undefined) ?? {};
            const lastSyncedAt = a.last_synced_at
              ? new Date(String(a.last_synced_at)).toISOString()
              : null;
            const isStale = lastSyncedAt
              ? Date.now() - Date.parse(lastSyncedAt) > 7 * 24 * 60 * 60 * 1000
              : false;
            const status = String(a.status || 'ACTIVE');
            return {
              platform: String(a.provider || 'UNKNOWN').toUpperCase(),
              handle: a.username ? String(a.username).replace(/^@/, '') : null,
              channelName: a.account_type ? String(a.account_type) : null,
              avatarUrl: a.profile_picture_url ? String(a.profile_picture_url) : null,
              connectionStatus: status,
              verificationStatus: status === 'ACTIVE' ? 'VERIFIED' : status,
              followersCount: typeof a.followers_count === 'number' ? a.followers_count : null,
              mediaCount: typeof a.media_count === 'number' ? a.media_count : null,
              viewsCount:
                typeof a.views_count === 'number'
                  ? a.views_count
                  : typeof caps.channelViews === 'number'
                  ? caps.channelViews
                  : null,
              engagementRate: typeof a.engagement_rate === 'number' ? a.engagement_rate : null,
              lastSyncedAt,
              syncTier: a.sync_tier ? String(a.sync_tier) : null,
              isStale,
            };
          })
        : socialAccountsStatus === 'OK'
        ? Object.entries(socialLinks).map(([platform, handle]) => ({
            platform: platform.toUpperCase(),
            handle: handle || null,
            channelName: null,
            avatarUrl: null,
            connectionStatus: handle ? 'LINKED' : 'NOT_CONNECTED',
            verificationStatus: handle ? 'UNVERIFIED' : 'NOT_CONNECTED',
            followersCount: null,
            mediaCount: null,
            viewsCount: null,
            engagementRate: null,
            lastSyncedAt: pub?.updatedAt ? new Date(String(pub.updatedAt)).toISOString() : null,
            syncTier: null,
            isStale: false,
          }))
        : [];

    const mappedPackages: CreatorDetailRecord['storefront']['packages'] = [
      ...rateCards.map((r) => ({
        id: String(r.id || r._id),
        kind: 'RATE_CARD' as const,
        platform: r.platform ? String(r.platform) : null,
        title: String(r.title || 'Rate Card Item'),
        pricePaise: String(Math.round(Number(r.price ?? 0) * 100)),
        status: String(r.status || 'ACTIVE'),
      })),
      ...pkgs.map((p) => ({
        id: String(p.id || p._id),
        kind: 'PACKAGE' as const,
        platform: null,
        title: String(p.name || p.title || 'Package'),
        pricePaise: String(p.discountedPricePaise ?? p.originalPricePaise ?? p.pricePaise ?? '0'),
        status: p.isActive === false ? 'PAUSED' : String(p.status || 'ACTIVE'),
      })),
    ];

    const latestSyncMs = socialAccounts
      .map((s) => (s.lastSyncedAt ? Date.parse(s.lastSyncedAt) : 0))
      .reduce((max, t) => (t > max ? t : max), 0);

    const activeBookingsCount = bookings.filter(
      (b) => !['COMPLETED', 'CANCELLED', 'REFUNDED', 'EXPIRED'].includes(String(b.status))
    ).length;

    const slug = pub?.slug ? String(pub.slug) : null;

    return {
      overview: {
        userId,
        displayName: String(c.displayName || 'Creator'),
        handle: slug,
        category: String(c.category || 'Creator'),
        country: String(c.country || 'Not provided'),
        accountStatus: String(u?.status || 'ACTIVE'),
        profileStatus: String(c.profileStatus || 'DRAFT'),
        storefrontVisibility: pub ? String(pub.visibility || 'PUBLIC') : null,
        connectedPlatforms: [...new Set(socialAccounts.map((s) => s.platform))],
        lastSyncAt:
          latestSyncMs > 0
            ? new Date(latestSyncMs).toISOString()
            : pub?.updatedAt
            ? new Date(String(pub.updatedAt)).toISOString()
            : null,
        activeBookingsCount,
        createdAt: c.createdAt ? new Date(String(c.createdAt)).toISOString() : new Date().toISOString(),
        maskedEmail: maskEmail(String(u?.email || 'unknown@unknown')),
        bio: c.bio ? String(c.bio) : null,
        location: c.location ? String(c.location) : null,
        kycStatus: kyc?.status ? String(kyc.status) : null,
      },
      socialAccountsStatus,
      storefrontStatus,
      socialAccounts,
      storefront: {
        slug,
        headline: pub?.headline ? String(pub.headline) : null,
        visibility: pub ? String(pub.visibility || 'PUBLIC') : null,
        profileUrl: slug ? `https://adzunova.tech/c/${encodeURIComponent(slug)}` : null,
        availabilityConfigured: availCount > 0,
        packagesCount: mappedPackages.length,
        packages: mappedPackages,
      },
      bookings: bookings.map((bk) => ({
        bookingId: String(bk.bookingId || bk._id),
        title: String(bk.title || bk.deliverableTitle || 'Creator Booking'),
        status: String(bk.status || 'UNKNOWN'),
        creatorNetPaise: String(bk.quote?.creatorNetPayoutPaise ?? '0'),
        createdAt: bk.createdAt ? new Date(String(bk.createdAt)).toISOString() : new Date().toISOString(),
      })),
      activity: auditLogs.map((l) => ({
        id: l.id,
        action: l.action,
        actorStaffId: l.actorStaffId,
        reason: l.reason,
        createdAt:
          l.createdAt instanceof Date
            ? l.createdAt.toISOString()
            : new Date(l.createdAt).toISOString(),
      })),
    };
  }

  async applyCreatorAction(input: {
    userId: string;
    action: 'REQUEST_INFO' | 'ADD_NOTE' | 'VERIFY_PROFILE' | 'MODERATE_PROFILE' | 'RESTRICT' | 'SUSPEND' | 'REINSTATE';
    expectedCurrentStatus?: string;
    reason: string;
    actorStaffId: string;
  }) {
    const c = await this.identityDb.collection('creator_profiles').findOne({ userId: input.userId });
    if (!c) return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Creator not found.' };

    const u = await this.identityDb
      .collection('users')
      .findOne({ $or: [{ _id: input.userId as never }, { id: input.userId }] });
    const currentStatus = String(u?.status || 'ACTIVE');

    if (input.expectedCurrentStatus && currentStatus !== input.expectedCurrentStatus) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Creator status changed to ${currentStatus}. Refresh before retrying.`,
      };
    }

    let nextStatus = currentStatus;
    let nextProfileStatus = String(c.profileStatus || 'DRAFT');
    if (input.action === 'VERIFY_PROFILE') nextProfileStatus = 'VERIFIED';
    else if (input.action === 'SUSPEND') nextStatus = 'SUSPENDED';
    else if (input.action === 'RESTRICT') nextStatus = 'PENDING_VERIFICATION';
    else if (input.action === 'REINSTATE') nextStatus = 'ACTIVE';

    const now = new Date();
    await this.identityDb
      .collection('creator_profiles')
      .updateOne({ userId: input.userId }, { $set: { profileStatus: nextProfileStatus, updatedAt: now } });
    if (nextStatus !== currentStatus) {
      await this.identityDb
        .collection('users')
        .updateOne(
          { $or: [{ _id: input.userId as never }, { id: input.userId }] },
          { $set: { status: nextStatus, updatedAt: now } }
        );
    }

    const activeBookingsImpacted = await this.paymentsDb.collection('pay_bookings').countDocuments({
      creatorId: input.userId,
      status: { $nin: ['COMPLETED', 'CANCELLED', 'REFUNDED', 'EXPIRED'] },
    });

    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `CREATOR_${input.action}`,
      targetType: 'creator_profile',
      targetId: input.userId,
      reason: input.reason,
      metadata: { beforeStatus: currentStatus, afterStatus: nextStatus, activeBookingsImpacted },
    });

    return { ok: true as const, newStatus: nextStatus, activeBookingsImpacted };
  }

  async listPortalStaff(params: {
    q?: string;
    role?: string;
    status?: string;
    invitationState?: string;
  }): Promise<StaffDirectoryResponse> {
    const filter: Record<string, unknown> = {};
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ displayName: regex }, { email: regex }];
    }
    if (params.role) filter.primaryRole = params.role;
    if (params.status) filter.status = params.status;

    const [staffDocs, inviteDocs] = await Promise.all([
      this.adminDb.collection<StaffAccount>('staff_accounts').find(filter).sort({ createdAt: -1 }).toArray(),
      this.adminDb.collection<StaffInvitation>('staff_invitations').find({}).sort({ createdAt: -1 }).toArray(),
    ]);

    const staff = await Promise.all(
      staffDocs.map(async (s) => {
        const passkeyCount = await this.adminDb
          .collection('staff_webauthn_credentials')
          .countDocuments({ staffId: s.id, revokedAt: null });
        return {
          id: s.id,
          maskedEmail: maskEmail(s.email),
          displayName: s.displayName,
          primaryRole: s.primaryRole,
          status: s.status,
          passkeyCount,
          lastLoginAt: s.lastLoginAt ? new Date(s.lastLoginAt).toISOString() : null,
          createdAt: new Date(s.createdAt).toISOString(),
        };
      })
    );

    const now = Date.now();
    const invitations: StaffDirectoryResponse['invitations'] = [];
    for (const inv of inviteDocs) {
      const exp = new Date(inv.expiresAt);
      const state: StaffDirectoryResponse['invitations'][number]['status'] = inv.usedAt
        ? 'ACCEPTED'
        : exp.getTime() <= now
          ? 'EXPIRED'
          : inv.requiresDualApproval && !inv.approvedBy
            ? 'AWAITING_APPROVAL'
            : 'SENT';
      if (params.invitationState && state !== params.invitationState) continue;
      if (params.q?.trim() && !inv.email.toLowerCase().includes(params.q.trim().toLowerCase())) continue;
      invitations.push({
        id: inv.id,
        maskedEmail: maskEmail(inv.email),
        role: inv.role,
        status: state,
        invitedBy: inv.invitedBy ?? null,
        approvedBy: inv.approvedBy ?? null,
        expiresAt: exp.toISOString(),
        usedAt: inv.usedAt ? new Date(inv.usedAt).toISOString() : null,
        createdAt: new Date(inv.createdAt).toISOString(),
      });
    }

    return { staff, invitations };
  }

  async getPortalStaffDetail(staffId: string) {
    const s = await this.adminDb.collection<StaffAccount>('staff_accounts').findOne({ id: staffId });
    if (!s) return null;
    const now = new Date();
    const [passkeyCount, activeSessionsCount, logs] = await Promise.all([
      this.adminDb
        .collection('staff_webauthn_credentials')
        .countDocuments({ staffId, revokedAt: null }),
      this.adminDb.collection('staff_sessions').countDocuments({
        staffId,
        state: 'ACTIVE',
        revokedAt: null,
        expiresAt: { $gt: now },
        idleExpiresAt: { $gt: now },
      }),
      this.adminDb
        .collection<StaffAuditLogRecord>('staff_audit_logs')
        .find({ $or: [{ actorStaffId: staffId }, { targetId: staffId }] })
        .sort({ seq: -1 })
        .limit(25)
        .toArray(),
    ]);

    return {
      account: {
        id: s.id,
        maskedEmail: maskEmail(s.email),
        displayName: s.displayName,
        primaryRole: s.primaryRole,
        status: s.status,
        passkeyCount,
        lastLoginAt: s.lastLoginAt ? new Date(s.lastLoginAt).toISOString() : null,
        createdAt: new Date(s.createdAt).toISOString(),
      },
      activeSessionsCount,
      auditHistory: logs.map((l) => ({
        id: l.id,
        action: l.action,
        targetType: l.targetType,
        targetId: l.targetId,
        reason: l.reason,
        createdAt: new Date(l.createdAt).toISOString(),
      })),
    };
  }

  async findPendingInvitationByEmail(email: string): Promise<boolean> {
    const count = await this.adminDb.collection('staff_invitations').countDocuments({
      email: email.toLowerCase(),
      usedAt: null,
      expiresAt: { $gt: new Date() },
    });
    return count > 0;
  }

  async revokeStaffInvitation(invitationId: string, now: Date): Promise<boolean> {
    const res = await this.adminDb
      .collection('staff_invitations')
      .updateOne(
        { id: invitationId, usedAt: null },
        { $set: { expiresAt: new Date(now.getTime() - 1000) } }
      );
    return res.modifiedCount > 0;
  }

  async refreshInvitationExpiry(
    invitationId: string,
    newTokenHash: string,
    newExpiresAt: Date
  ): Promise<{ email: string; role: string } | null> {
    const doc = await this.adminDb
      .collection<StaffInvitation>('staff_invitations')
      .findOneAndUpdate(
        { id: invitationId, usedAt: null },
        { $set: { tokenHash: newTokenHash, expiresAt: newExpiresAt } },
        { returnDocument: 'after' }
      );
    return doc ? { email: doc.email, role: doc.role } : null;
  }

  async updateStaffRoleAndStatus(input: {
    staffId: string;
    newRole?: string;
    newStatus?: 'ACTIVE' | 'SUSPENDED';
    now: Date;
  }) {
    const s = await this.adminDb.collection<StaffAccount>('staff_accounts').findOne({ id: input.staffId });
    if (!s) return { ok: false as const };
    const beforeRole = s.primaryRole;
    const beforeStatus = s.status;
    const updates: Record<string, unknown> = { updatedAt: input.now };
    if (input.newRole) updates.primaryRole = input.newRole;
    if (input.newStatus) updates.status = input.newStatus;

    await this.adminDb
      .collection('staff_accounts')
      .updateOne({ id: input.staffId }, { $set: updates });

    if (input.newStatus === 'SUSPENDED') {
      await this.adminDb
        .collection('staff_sessions')
        .updateMany({ staffId: input.staffId, revokedAt: null }, { $set: { state: 'REVOKED', revokedAt: input.now } });
    }
    return { ok: true as const, beforeRole, beforeStatus };
  }

  private async ensureVerificationCaseState(input: {
    caseId: string;
    entityType: 'BRAND' | 'CREATOR';
    entityId: string;
    defaultState: VerificationReviewState;
    riskLevel: 'STANDARD' | 'HIGH';
    updatedAt: Date;
  }): Promise<VerificationCaseStateRecord> {
    const existing = await this.adminDb
      .collection<VerificationCaseStateRecord>('verification_cases')
      .findOne({ caseId: input.caseId });
    if (existing) return existing;

    const created: VerificationCaseStateRecord = {
      caseId: input.caseId,
      entityType: input.entityType,
      entityId: input.entityId,
      reviewState: input.defaultState,
      riskLevel: input.riskLevel,
      requiresSecondReview: input.riskLevel === 'HIGH',
      firstReviewerStaffId: null,
      assignedToStaffId: null,
      assignedToName: null,
      version: 1,
      updatedAt: input.updatedAt,
      history: [],
    };
    await this.adminDb
      .collection<VerificationCaseStateRecord>('verification_cases')
      .updateOne({ caseId: input.caseId }, { $setOnInsert: created }, { upsert: true });
    return (
      (await this.adminDb
        .collection<VerificationCaseStateRecord>('verification_cases')
        .findOne({ caseId: input.caseId })) ?? created
    );
  }

  async listVerificationQueue(params: {
    actorStaffId: string;
    actorRole: string;
    view?: VerificationQueueView;
    q?: string;
    entityType?: 'BRAND' | 'CREATOR';
    reviewState?: VerificationReviewState;
    assignee?: string;
    submittedFrom?: string;
    submittedTo?: string;
    sort?: 'submitted_asc' | 'submitted_desc';
    page: number;
    limit: number;
  }) {
    const canBrands = hasPermission(params.actorRole, 'brands:read');
    const canCreators = hasPermission(params.actorRole, 'creators:read');

    const [brands, creators, savedCases] = await Promise.all([
      canBrands
        ? this.identityDb
            .collection('brand_profiles')
            .find({})
            .sort({ createdAt: -1 })
            .limit(200)
            .toArray()
        : Promise.resolve([]),
      canCreators
        ? this.identityDb
            .collection('creator_profiles')
            .find({})
            .sort({ createdAt: -1 })
            .limit(200)
            .toArray()
        : Promise.resolve([]),
      this.adminDb
        .collection<VerificationCaseStateRecord>('verification_cases')
        .find({})
        .limit(400)
        .toArray(),
    ]);

    const caseMap = new Map(savedCases.map((c) => [c.caseId, c]));
    const rows: Array<{ item: VerificationQueueItem; submittedAtMs: number }> = [];

    for (const b of brands) {
      const userId = String(b.userId);
      const caseId = `brand:${userId}`;
      const saved = caseMap.get(caseId);
      const isHighRisk = b.accountType === 'ENTERPRISE' || b.domainVerified === false;
      const reviewState = saved?.reviewState ?? deriveInitialBrandReviewState(b.verificationStatus as string | undefined);
      const assignedToStaffId = saved?.assignedToStaffId ?? null;
      const assignedToName = saved?.assignedToName ?? null;
      const riskLevel = saved?.riskLevel ?? (isHighRisk ? 'HIGH' : 'STANDARD');
      const requiresSecondReview = saved?.requiresSecondReview ?? isHighRisk;
      const createdAt = b.createdAt instanceof Date ? b.createdAt : new Date(String(b.createdAt || Date.now()));

      rows.push({
        submittedAtMs: createdAt.getTime(),
        item: {
          caseId,
          entityType: 'BRAND',
          entityId: userId,
          applicantName: String(b.companyName || 'Brand'),
          subtitle: String(b.website || b.industry || ''),
          submittedAt: createdAt.toISOString(),
          assignedToStaffId,
          assignedToName,
          reviewState,
          riskLevel,
          requiresSecondReview,
          nextAction: deriveNextActionLabel(reviewState, assignedToStaffId),
          href: `/verification/${encodeURIComponent(caseId)}`,
        },
      });
    }

    for (const c of creators) {
      const userId = String(c.userId);
      const caseId = `creator:${userId}`;
      const saved = caseMap.get(caseId);
      const reviewState = saved?.reviewState ?? deriveInitialCreatorReviewState(c.profileStatus as string | undefined);
      const assignedToStaffId = saved?.assignedToStaffId ?? null;
      const assignedToName = saved?.assignedToName ?? null;
      const riskLevel = saved?.riskLevel ?? 'STANDARD';
      const requiresSecondReview = saved?.requiresSecondReview ?? false;
      const createdAt = c.createdAt instanceof Date ? c.createdAt : new Date(String(c.createdAt || Date.now()));

      rows.push({
        submittedAtMs: createdAt.getTime(),
        item: {
          caseId,
          entityType: 'CREATOR',
          entityId: userId,
          applicantName: String(c.displayName || 'Creator'),
          subtitle: String(c.category || ''),
          submittedAt: createdAt.toISOString(),
          assignedToStaffId,
          assignedToName,
          reviewState,
          riskLevel,
          requiresSecondReview,
          nextAction: deriveNextActionLabel(reviewState, assignedToStaffId),
          href: `/verification/${encodeURIComponent(caseId)}`,
        },
      });
    }

    const isOpen = (s: VerificationReviewState) => s !== 'APPROVED' && s !== 'REJECTED';
    const viewCounts = {
      all: rows.length,
      assigned: rows.filter((r) => isOpen(r.item.reviewState) && r.item.assignedToStaffId === params.actorStaffId).length,
      unassigned: rows.filter((r) => isOpen(r.item.reviewState) && !r.item.assignedToStaffId).length,
      awaiting_evidence: rows.filter((r) => r.item.reviewState === 'AWAITING_EVIDENCE').length,
      second_review: rows.filter((r) => r.item.reviewState === 'NEEDS_SECOND_REVIEW').length,
    };

    const q = params.q?.trim().toLowerCase() || '';
    const fromMs = params.submittedFrom ? Date.parse(params.submittedFrom) : NaN;
    const toMs = params.submittedTo ? Date.parse(params.submittedTo) : NaN;

    let filtered = rows.filter(({ item, submittedAtMs }) => {
      if (params.view === 'assigned') {
        if (!isOpen(item.reviewState) || item.assignedToStaffId !== params.actorStaffId) return false;
      } else if (params.view === 'unassigned') {
        if (!isOpen(item.reviewState) || item.assignedToStaffId !== null) return false;
      } else if (params.view === 'awaiting_evidence') {
        if (item.reviewState !== 'AWAITING_EVIDENCE') return false;
      } else if (params.view === 'second_review') {
        if (item.reviewState !== 'NEEDS_SECOND_REVIEW') return false;
      }

      if (params.entityType && item.entityType !== params.entityType) return false;
      if (params.reviewState && item.reviewState !== params.reviewState) return false;
      if (params.assignee === 'me' && item.assignedToStaffId !== params.actorStaffId) return false;
      if (params.assignee === 'unassigned' && item.assignedToStaffId !== null) return false;
      if (params.assignee && params.assignee !== 'me' && params.assignee !== 'unassigned' && item.assignedToStaffId !== params.assignee) return false;
      if (!Number.isNaN(fromMs) && submittedAtMs < fromMs) return false;
      if (!Number.isNaN(toMs) && submittedAtMs > toMs) return false;

      if (q) {
        const hay = `${item.caseId} ${item.entityId} ${item.applicantName} ${item.subtitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    filtered = filtered.sort((a, b) =>
      params.sort === 'submitted_asc'
        ? a.submittedAtMs - b.submittedAtMs
        : b.submittedAtMs - a.submittedAtMs
    );

    const total = filtered.length;
    const start = (params.page - 1) * params.limit;
    const items = filtered.slice(start, start + params.limit).map((r) => r.item);

    return { items, total, page: params.page, limit: params.limit, viewCounts };
  }

  async getVerificationCaseDetail(
    caseId: string,
    actorRole: string
  ): Promise<VerificationCaseDetail | null> {
    if (caseId.startsWith('brand:')) {
      if (!hasPermission(actorRole, 'brands:read')) return null;
      const userId = caseId.slice('brand:'.length);
      const [b, u] = await Promise.all([
        this.identityDb.collection('brand_profiles').findOne({ userId }),
        this.identityDb.collection('users').findOne({ $or: [{ id: userId }, { _id: userId as never }] }),
      ]);
      if (!b) return null;

      const createdAt = b.createdAt instanceof Date ? b.createdAt : new Date(String(b.createdAt || Date.now()));
      const updatedAt = b.updatedAt instanceof Date ? b.updatedAt : createdAt;
      const isHighRisk = b.accountType === 'ENTERPRISE' || !u?.emailVerified;
      const st = await this.ensureVerificationCaseState({
        caseId,
        entityType: 'BRAND',
        entityId: userId,
        defaultState: deriveInitialBrandReviewState(b.verificationStatus as string | undefined),
        riskLevel: isHighRisk ? 'HIGH' : 'STANDARD',
        updatedAt,
      });

      const maskedEmail = maskEmail(String(u?.email || b.billingContact?.email || 'unknown@example.com'));
      const maskedPan = maskTaxId(b.pan as string | undefined);
      const maskedGstin = maskTaxId(b.gstin as string | undefined);
      const maskedCin = maskTaxId(b.cin as string | undefined);
      const { signals, evidenceChecklist } = buildBrandVerificationSignals({
        emailVerified: Boolean(u?.emailVerified),
        domainVerified: Boolean(b.domainVerified ?? b.checklistState?.domainProof ?? u?.emailVerified),
        website: (b.website as string | undefined) ?? null,
        pan: (b.pan as string | undefined) ?? null,
        gstin: (b.gstin as string | undefined) ?? null,
        cin: (b.cin as string | undefined) ?? null,
        verificationStatus: (b.verificationStatus as string | undefined) ?? null,
        businessVerification: Boolean(b.checklistState?.businessVerification),
        maskedEmail,
        maskedPan,
        maskedGstin,
        maskedCin,
      });

      return {
        caseId: st.caseId,
        entityType: 'BRAND',
        entityId: userId,
        applicantName: String(b.companyName || 'Brand'),
        subtitle: `${String(b.industry || 'Brand')} · ${String(b.country || 'IN')}`,
        reviewState: st.reviewState,
        riskLevel: st.riskLevel,
        requiresSecondReview: st.requiresSecondReview,
        firstReviewerStaffId: st.firstReviewerStaffId,
        assignedToStaffId: st.assignedToStaffId,
        assignedToName: st.assignedToName,
        submittedAt: createdAt.toISOString(),
        updatedAt: (st.updatedAt instanceof Date ? st.updatedAt : new Date(st.updatedAt)).toISOString(),
        version: st.version,
        entityHref: `/brands/${userId}`,
        signals,
        evidenceChecklist,
        maskedMetadata: {
          contactEmail: maskedEmail,
          pan: maskedPan,
          gstin: maskedGstin,
          cin: maskedCin,
        },
        history: st.history ?? [],
      };
    }

    if (caseId.startsWith('creator:')) {
      if (!hasPermission(actorRole, 'creators:read')) return null;
      const userId = caseId.slice('creator:'.length);
      const [c, u, kyc, socialDocs] = await Promise.all([
        this.identityDb.collection('creator_profiles').findOne({ userId }),
        this.identityDb.collection('users').findOne({ $or: [{ id: userId }, { _id: userId as never }] }),
        this.paymentsDb.collection('pay_creator_kyc').findOne({ creatorId: userId }),
        this.creatorDb.collection('social_accounts').countDocuments({ userId }),
      ]);
      if (!c) return null;

      const createdAt = c.createdAt instanceof Date ? c.createdAt : new Date(String(c.createdAt || Date.now()));
      const updatedAt = c.updatedAt instanceof Date ? c.updatedAt : createdAt;
      const st = await this.ensureVerificationCaseState({
        caseId,
        entityType: 'CREATOR',
        entityId: userId,
        defaultState: deriveInitialCreatorReviewState(c.profileStatus as string | undefined),
        riskLevel: 'STANDARD',
        updatedAt,
      });

      const maskedEmail = maskEmail(String(u?.email || 'creator@example.com'));
      const socialLinksCount = c.socialLinks && typeof c.socialLinks === 'object' ? Object.keys(c.socialLinks).length : 0;
      const { signals, evidenceChecklist } = buildCreatorVerificationSignals({
        emailVerified: Boolean(u?.emailVerified),
        onboardingCompleted: Boolean(c.onboardingCompleted),
        profileStatus: String(c.profileStatus || 'DRAFT'),
        socialCount: Math.max(socialDocs, socialLinksCount),
        kycStatus: (kyc?.kycStatus as string | undefined) ?? null,
        maskedEmail,
      });

      return {
        caseId: st.caseId,
        entityType: 'CREATOR',
        entityId: userId,
        applicantName: String(c.displayName || 'Creator'),
        subtitle: `${String(c.category || 'Creator')} · ${String(c.country || 'IN')}`,
        reviewState: st.reviewState,
        riskLevel: st.riskLevel,
        requiresSecondReview: st.requiresSecondReview,
        firstReviewerStaffId: st.firstReviewerStaffId,
        assignedToStaffId: st.assignedToStaffId,
        assignedToName: st.assignedToName,
        submittedAt: createdAt.toISOString(),
        updatedAt: (st.updatedAt instanceof Date ? st.updatedAt : new Date(st.updatedAt)).toISOString(),
        version: st.version,
        entityHref: `/creators/${userId}`,
        signals,
        evidenceChecklist,
        maskedMetadata: {
          contactEmail: maskedEmail,
          pan: null,
          gstin: null,
          cin: null,
        },
        history: st.history ?? [],
      };
    }

    return null;
  }

  async applyVerificationCaseAction(input: {
    caseId: string;
    action:
      | 'CLAIM'
      | 'ASSIGN'
      | 'REQUEST_EVIDENCE'
      | 'APPROVE'
      | 'REJECT'
      | 'ESCALATE'
      | 'ADD_NOTE';
    actorStaffId: string;
    actorName: string;
    actorRole: string;
    assignToStaffId?: string;
    reason?: string;
    note?: string;
    expectedVersion?: number;
  }) {
    const isBrand = input.caseId.startsWith('brand:');
    const isCreator = input.caseId.startsWith('creator:');
    if (!isBrand && !isCreator) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Case not found.' };
    }

    const requiredWritePerm = isBrand ? 'brands:write' : 'creators:write';
    if (!hasPermission(input.actorRole, requiredWritePerm)) {
      return { ok: false as const, code: 'FORBIDDEN' as const, detail: 'Insufficient role permissions.' };
    }

    const detailBefore = await this.getVerificationCaseDetail(input.caseId, input.actorRole);
    if (!detailBefore) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Case not found.' };
    }

    const current = await this.adminDb
      .collection<VerificationCaseStateRecord>('verification_cases')
      .findOne({ caseId: input.caseId });
    if (!current) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Case state not found.' };
    }

    if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Case was updated concurrently (current state: ${current.reviewState}, version: ${current.version}).`,
        latest: detailBefore,
      };
    }

    let assignToName: string | null = null;
    if (input.action === 'ASSIGN' && input.assignToStaffId) {
      const targetStaff = await this.adminDb
        .collection<StaffAccount>('staff_accounts')
        .findOne({ id: input.assignToStaffId });
      if (!targetStaff) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Assignee staff account not found.' };
      }
      assignToName = targetStaff.displayName;
    }

    const transition = computeVerificationTransition({
      current,
      action: input.action,
      actorStaffId: input.actorStaffId,
      actorName: input.actorName,
      assignToStaffId: input.assignToStaffId,
      assignToName,
      reason: input.reason,
      note: input.note,
      now: new Date(),
    });

    if (!transition.ok) {
      return transition;
    }

    const updatedDoc = await this.adminDb
      .collection<VerificationCaseStateRecord>('verification_cases')
      .findOneAndUpdate(
        { caseId: input.caseId, version: current.version },
        { $set: transition.next },
        { returnDocument: 'after' }
      );

    if (!updatedDoc) {
      const latest = await this.getVerificationCaseDetail(input.caseId, input.actorRole);
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: 'Case was updated concurrently by another reviewer.',
        latest: latest ?? undefined,
      };
    }

    if (transition.domainStatusSync) {
      if (isBrand) {
        await this.identityDb.collection('brand_profiles').updateOne(
          { userId: current.entityId },
          {
            $set: {
              verificationStatus:
                transition.domainStatusSync === 'VERIFIED'
                  ? 'VERIFIED'
                  : transition.domainStatusSync === 'REJECTED'
                  ? 'RESTRICTED'
                  : 'PENDING',
              updatedAt: new Date(),
            },
          }
        );
      } else {
        await this.identityDb.collection('creator_profiles').updateOne(
          { userId: current.entityId },
          {
            $set: {
              profileStatus:
                transition.domainStatusSync === 'VERIFIED'
                  ? 'VERIFIED'
                  : transition.domainStatusSync === 'REJECTED'
                  ? 'RESTRICTED'
                  : 'CHANGES_REQUESTED',
              updatedAt: new Date(),
            },
          }
        );
      }
    }

    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `VERIFICATION_${input.action}`,
      targetType: isBrand ? 'brand_profile' : 'creator_profile',
      targetId: current.entityId,
      reason: input.reason ?? input.note ?? null,
      metadata: {
        caseId: input.caseId,
        fromState: current.reviewState,
        toState: transition.next.reviewState,
        version: transition.next.version,
      },
    });

    const updatedDetail = await this.getVerificationCaseDetail(input.caseId, input.actorRole);
    return { ok: true as const, detail: updatedDetail! };
  }

  async listBookings(params: {
    q?: string;
    status?: string;
    brandId?: string;
    creatorId?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: 'updated_desc' | 'updated_asc';
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (params.status) filter.status = params.status;
    if (params.brandId) filter.brandId = params.brandId;
    if (params.creatorId) filter.creatorId = params.creatorId;
    if (params.dateFrom || params.dateTo) {
      const range: Record<string, string> = {};
      if (params.dateFrom) range.$gte = params.dateFrom;
      if (params.dateTo) range.$lte = params.dateTo;
      filter.createdAt = range;
    }
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { bookingId: regex },
        { brandName: regex },
        { creatorName: regex },
        { brandId: regex },
        { creatorId: regex },
        { itemTitle: regex },
      ];
    }

    const col = this.paymentsDb.collection('pay_bookings');
    const sortDir = params.sort === 'updated_asc' ? 1 : -1;
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ updatedAt: sortDir, createdAt: sortDir })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    const bookingIds = docs.map((d) => String(d.bookingId));
    const [agreements, attempts] = bookingIds.length
      ? await Promise.all([
          this.paymentsDb
            .collection('pay_agreements')
            .find({ bookingId: { $in: bookingIds }, isActive: true })
            .toArray(),
          this.paymentsDb
            .collection('pay_payment_attempts')
            .find({ bookingId: { $in: bookingIds } })
            .sort({ createdAt: -1 })
            .toArray(),
        ])
      : [[], []];

    const agrMap = new Map<string, Record<string, unknown>>();
    for (const a of agreements) agrMap.set(String(a.bookingId), a);

    const attMap = new Map<string, Record<string, unknown>>();
    for (const att of attempts) {
      const bid = String(att.bookingId);
      if (!attMap.has(bid)) attMap.set(bid, att);
    }

    const items: BookingDirectoryItem[] = docs.map((d) => {
      const bid = String(d.bookingId);
      const quote = parseQuotePaise((d.quoteSnapshot as Record<string, unknown>) ?? {});
      const agr = agrMap.get(bid);
      const att = attMap.get(bid);
      const attStatus = att?.status ? String(att.status) : null;
      const captured =
        att && (attStatus === 'CAPTURED' || attStatus === 'CAPTURED_NO_ROUTE')
          ? String(att.amountPaise ?? '0')
          : null;
      return {
        bookingId: bid,
        brandId: String(d.brandId ?? ''),
        brandName: String(d.brandName ?? 'Brand'),
        creatorId: String(d.creatorId ?? ''),
        creatorName: String(d.creatorName ?? 'Creator'),
        itemTitle: String(d.itemTitle ?? 'Booking'),
        status: String(d.status ?? 'UNKNOWN'),
        agreementStatus: agr?.status ? String(agr.status) : null,
        paymentStatus: attStatus,
        fundsProtectionStatus: att?.fundsProtectionStatus ? String(att.fundsProtectionStatus) : null,
        quotedTotalPaise: quote.brandTotalPayablePaise,
        capturedAmountPaise: captured,
        creatorNetPaise: quote.creatorNetPaise,
        currency: quote.currency,
        lastActivityAt: String(d.updatedAt ?? d.createdAt ?? new Date().toISOString()),
        createdAt: String(d.createdAt ?? new Date().toISOString()),
      };
    });

    return { items, total, page: params.page, limit: params.limit };
  }

  async getBookingDetail(bookingId: string): Promise<BookingDetailRecord | null> {
    const b = await this.paymentsDb.collection('pay_bookings').findOne({ bookingId });
    if (!b) return null;

    const [agr, attemptDocs, eventDocs, reconDocs, delivDocs, adminLogs] = await Promise.all([
      this.paymentsDb.collection('pay_agreements').findOne({ bookingId, isActive: true }),
      this.paymentsDb
        .collection('pay_payment_attempts')
        .find({ bookingId })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
      this.paymentsDb
        .collection('pay_booking_events')
        .find({ bookingId })
        .sort({ createdAt: 1 })
        .limit(100)
        .toArray(),
      this.paymentsDb
        .collection('pay_reconciliation_items')
        .find({ bookingId })
        .sort({ createdAt: -1 })
        .limit(10)
        .toArray(),
      this.paymentsDb
        .collection('pay_deliverable_submissions')
        .find({ bookingId })
        .sort({ submittedAt: -1 })
        .limit(20)
        .toArray(),
      this.adminDb
        .collection<StaffAuditLogRecord>('staff_audit_logs')
        .find({ targetType: 'pay_booking', targetId: bookingId })
        .sort({ createdAt: 1 })
        .limit(50)
        .toArray(),
    ]);

    const quote = parseQuotePaise((b.quoteSnapshot as Record<string, unknown>) ?? {});
    const agreement = agr
      ? {
          agreementId: String(agr.agreementId),
          version: Number(agr.version ?? 1),
          templateVersion: String(agr.templateVersion ?? ''),
          status: String(agr.status ?? 'DRAFT'),
          provider: String(agr.provider ?? 'ADZUNOVA_FIRST_PARTY'),
          brandSignedAt: agr.brandSignedAt ? String(agr.brandSignedAt) : null,
          creatorSignedAt: agr.creatorSignedAt ? String(agr.creatorSignedAt) : null,
          hasOriginalPdf: Boolean(agr.pdfObjectKey),
          hasSignedPdf: Boolean(agr.signedPdfObjectKey),
          pdfObjectKey: agr.pdfObjectKey ? String(agr.pdfObjectKey) : null,
          signedPdfObjectKey: agr.signedPdfObjectKey ? String(agr.signedPdfObjectKey) : null,
        }
      : null;

    const paymentAttempts = attemptDocs.map((a) => ({
      attemptId: String(a.attemptId),
      status: String(a.status ?? 'INITIATED'),
      amountPaise: String(a.amountPaise ?? '0'),
      currency: String(a.currency ?? 'INR'),
      providerOrderId: a.providerOrderId ? String(a.providerOrderId) : null,
      providerPaymentId: a.providerPaymentId ? String(a.providerPaymentId) : null,
      fundsProtectionStatus: a.fundsProtectionStatus ? String(a.fundsProtectionStatus) : null,
      receiptAvailable: Boolean(a.receiptObjectKey || a.receiptGeneratedAt),
      errorMessage: a.errorMessage ? String(a.errorMessage) : null,
      createdAt: String(a.createdAt ?? new Date().toISOString()),
    }));

    const reconciliation = reconDocs.map((r) => ({
      id: String(r.itemId ?? r._id ?? ''),
      status: String(r.status ?? 'OPEN'),
      discrepancyReason: r.reason ? String(r.reason) : r.discrepancyReason ? String(r.discrepancyReason) : null,
      checkedAt: String(r.updatedAt ?? r.createdAt ?? new Date().toISOString()),
    }));

    const deliverables = delivDocs.map((d) => ({
      submissionId: String(d.submissionId ?? d._id ?? ''),
      kind: String(d.kind ?? 'DRAFT'),
      version: Number(d.version ?? 1),
      status: String(d.status ?? 'SUBMITTED'),
      notes: d.notes ? String(d.notes) : null,
      submittedAt: String(d.submittedAt ?? d.createdAt ?? new Date().toISOString()),
    }));

    const blocker = deriveBookingBlockerSummary({
      bookingStatus: String(b.status ?? 'UNKNOWN'),
      isFrozen: Boolean(b.isFrozen),
      freezeReason: b.freezeReason ? String(b.freezeReason) : null,
      agreement,
      latestAttempt: paymentAttempts[0] ?? null,
      latestDeliverable: deliverables[0] ?? null,
      latestReconciliation: reconciliation[0] ?? null,
    });

    const timeline = [
      ...eventDocs.map((e) => ({
        id: String(e.eventId ?? e._id ?? ''),
        source: 'BOOKING_EVENT' as const,
        eventType: String(e.eventType ?? 'EVENT'),
        actorId: e.actorId ? String(e.actorId) : null,
        actorRole: e.actorRole ? String(e.actorRole) : null,
        fromStatus: e.fromStatus ? String(e.fromStatus) : null,
        toStatus: e.toStatus ? String(e.toStatus) : null,
        reason: e.reason ? String(e.reason) : null,
        createdAt: String(e.createdAt ?? new Date().toISOString()),
      })),
      ...adminLogs.map((l) => ({
        id: l.id,
        source: 'ADMIN_AUDIT' as const,
        eventType: l.action,
        actorId: l.actorStaffId ?? null,
        actorRole: 'STAFF',
        fromStatus: null,
        toStatus: null,
        reason: l.reason ?? null,
        createdAt:
          l.createdAt instanceof Date
            ? l.createdAt.toISOString()
            : new Date(l.createdAt).toISOString(),
      })),
    ].sort((a, z) => a.createdAt.localeCompare(z.createdAt));

    return {
      overview: {
        bookingId: String(b.bookingId),
        brandId: String(b.brandId ?? ''),
        brandName: String(b.brandName ?? 'Brand'),
        creatorId: String(b.creatorId ?? ''),
        creatorName: String(b.creatorName ?? 'Creator'),
        itemTitle: String(b.itemTitle ?? 'Booking'),
        itemKind: String(b.itemKind ?? 'PACKAGE'),
        quantity: Number(b.quantity ?? 1),
        deliveryDate: String(b.deliveryDate ?? ''),
        brief: String(b.brief ?? ''),
        status: String(b.status ?? 'UNKNOWN'),
        isFrozen: Boolean(b.isFrozen),
        freezeReason: b.freezeReason ? String(b.freezeReason) : null,
        counterRound: Number(b.counterRound ?? 0),
        revisionsUsed: Number(b.revisionsUsed ?? 0),
        feeConfigVersion: String(b.feeConfigVersion ?? 'default'),
        createdAt: String(b.createdAt ?? new Date().toISOString()),
        updatedAt: String(b.updatedAt ?? b.createdAt ?? new Date().toISOString()),
      },
      blocker,
      quote,
      agreement,
      paymentAttempts,
      reconciliation,
      deliverables,
      timeline,
    };
  }

  async recordBookingAdminAction(input: {
    bookingId: string;
    action: 'ADD_NOTE' | 'ESCALATE_SUPPORT' | 'ESCALATE_FINANCE';
    reason: string;
    actorStaffId: string;
  }) {
    const b = await this.paymentsDb.collection('pay_bookings').findOne({ bookingId: input.bookingId });
    if (!b) return { ok: false as const, code: 'NOT_FOUND' as const };
    if (input.action === 'ESCALATE_SUPPORT') {
      const staff = await this.adminDb.collection<StaffAccount>('staff_accounts').findOne({ id: input.actorStaffId });
      await this.createOrGetSupportTicket({
        bookingId: input.bookingId,
        brandId: b.brandId ? String(b.brandId) : undefined,
        creatorId: b.creatorId ? String(b.creatorId) : undefined,
        subject: `Support escalation for booking ${b.bookingReference ?? input.bookingId}`,
        category: 'BOOKING_ESCALATION',
        priority: 'HIGH',
        reason: input.reason,
        actorStaffId: input.actorStaffId,
        actorName: staff?.displayName ?? input.actorStaffId,
      });
    }
    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `BOOKING_${input.action}`,
      targetType: 'pay_booking',
      targetId: input.bookingId,
      reason: input.reason,
      metadata: { bookingStatus: b.status },
    });
    return { ok: true as const };
  }

  async listPayments(params: {
    q?: string;
    status?: string;
    fundsProtectionStatus?: string;
    mode?: 'test' | 'live';
    dateFrom?: string;
    dateTo?: string;
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (params.status) filter.status = params.status;
    if (params.fundsProtectionStatus) filter.fundsProtectionStatus = params.fundsProtectionStatus;
    if (params.dateFrom || params.dateTo) {
      const range: Record<string, string> = {};
      if (params.dateFrom) range.$gte = params.dateFrom;
      if (params.dateTo) range.$lte = params.dateTo;
      filter.createdAt = range;
    }
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { attemptId: regex },
        { bookingId: regex },
        { providerOrderId: regex },
        { providerPaymentId: regex },
        { receiptNumber: regex },
      ];
    }

    const col = this.paymentsDb.collection('pay_payment_attempts');
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    const bookingIds = Array.from(new Set(docs.map((d) => String(d.bookingId)).filter(Boolean)));
    const bookingDocs = bookingIds.length
      ? await this.paymentsDb
          .collection('pay_bookings')
          .find({ bookingId: { $in: bookingIds } })
          .toArray()
      : [];
    const bMap = new Map(bookingDocs.map((b) => [String(b.bookingId), b]));

    let items: PaymentDirectoryItem[] = docs.map((d) => {
      const bid = String(d.bookingId ?? '');
      const b = bMap.get(bid);
      const quote = parseQuotePaise((b?.quoteSnapshot as Record<string, unknown>) ?? {});
      const mode: 'test' | 'live' =
        d.providerMode === 'live' || String(d.providerOrderId ?? '').startsWith('order_live_')
          ? 'live'
          : 'test';
      const bStatus = String(b?.status ?? 'UNKNOWN');
      const fundsProtectionStatus = d.fundsProtectionStatus ? String(d.fundsProtectionStatus) : null;
      return {
        attemptId: String(d.attemptId),
        bookingId: bid,
        brandId: String(b?.brandId ?? d.brandId ?? ''),
        brandName: String(b?.brandName ?? 'Brand'),
        creatorId: String(b?.creatorId ?? d.creatorId ?? ''),
        creatorName: String(b?.creatorName ?? 'Creator'),
        quotedTotalPaise: quote.brandTotalPayablePaise,
        amountPaise: String(d.amountPaise ?? '0'),
        currency: String(d.currency ?? quote.currency),
        mode,
        status: String(d.status ?? 'INITIATED'),
        fundsProtectionStatus,
        deliveryEligible:
          fundsProtectionStatus === 'HELD' ||
          ['FUNDS_SECURED', 'IN_PROGRESS', 'COMPLETED', 'RELEASED', 'SETTLED'].includes(bStatus),
        settlementStatus: ['SETTLED', 'RELEASED'].includes(bStatus) ? bStatus : null,
        providerOrderId: d.providerOrderId ? String(d.providerOrderId) : null,
        providerPaymentId: d.providerPaymentId ? String(d.providerPaymentId) : null,
        receiptNumber: d.receiptNumber ? String(d.receiptNumber) : null,
        createdAt: String(d.createdAt ?? new Date().toISOString()),
      };
    });

    if (params.mode) {
      items = items.filter((i) => i.mode === params.mode);
    }

    return { items, total, page: params.page, limit: params.limit };
  }

  async getPaymentDetail(paymentId: string): Promise<PaymentDetailRecord | null> {
    const target = await this.paymentsDb.collection('pay_payment_attempts').findOne({
      $or: [
        { attemptId: paymentId },
        { providerPaymentId: paymentId },
        { providerOrderId: paymentId },
      ],
    });
    if (!target) return null;

    const bookingId = String(target.bookingId ?? '');
    const [b, agr, attemptDocs, webhookDocs, reconDocs, ledgerEntryDocs, ledgerLineDocs] = await Promise.all([
      this.paymentsDb.collection('pay_bookings').findOne({ bookingId }),
      this.paymentsDb.collection('pay_agreements').findOne({ bookingId, isActive: true }),
      this.paymentsDb
        .collection('pay_payment_attempts')
        .find({ bookingId })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
      this.paymentsDb
        .collection('pay_webhook_events')
        .find({
          $or: [
            { bookingId },
            ...(target.providerOrderId ? [{ orderId: target.providerOrderId }] : []),
            ...(target.providerPaymentId ? [{ paymentId: target.providerPaymentId }] : []),
          ],
        })
        .sort({ receivedAt: -1, createdAt: -1 })
        .limit(20)
        .toArray(),
      this.paymentsDb
        .collection('pay_reconciliation_items')
        .find({ $or: [{ bookingId }, { attemptId: String(target.attemptId) }] })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
      this.paymentsDb
        .collection('pay_ledger_entries')
        .find({ bookingId })
        .sort({ createdAt: -1 })
        .limit(30)
        .toArray(),
      this.paymentsDb
        .collection('pay_ledger_lines')
        .find({ bookingId })
        .limit(120)
        .toArray(),
    ]);

    const quote = parseQuotePaise((b?.quoteSnapshot as Record<string, unknown>) ?? {});
    const attempts = attemptDocs.map((a) => ({
      attemptId: String(a.attemptId),
      status: String(a.status ?? 'INITIATED'),
      fundsProtectionStatus: a.fundsProtectionStatus ? String(a.fundsProtectionStatus) : null,
      amountPaise: String(a.amountPaise ?? '0'),
      currency: String(a.currency ?? 'INR'),
      providerOrderId: a.providerOrderId ? String(a.providerOrderId) : null,
      providerPaymentId: a.providerPaymentId ? String(a.providerPaymentId) : null,
      errorMessage: a.errorMessage ? String(a.errorMessage) : null,
      createdAt: String(a.createdAt ?? new Date().toISOString()),
    }));

    const targetAttempt = attempts.find((a) => a.attemptId === String(target.attemptId)) ?? attempts[0];
    const blocker = deriveBookingBlockerSummary({
      bookingStatus: String(b?.status ?? 'UNKNOWN'),
      isFrozen: Boolean(b?.isFrozen),
      freezeReason: b?.freezeReason ? String(b.freezeReason) : null,
      agreement: agr
        ? {
            status: String(agr.status ?? 'DRAFT'),
            brandSignedAt: agr.brandSignedAt ? String(agr.brandSignedAt) : null,
            creatorSignedAt: agr.creatorSignedAt ? String(agr.creatorSignedAt) : null,
            pdfObjectKey: agr.pdfObjectKey ? String(agr.pdfObjectKey) : null,
            signedPdfObjectKey: agr.signedPdfObjectKey ? String(agr.signedPdfObjectKey) : null,
          }
        : null,
      latestAttempt: targetAttempt ?? null,
      latestDeliverable: null,
      latestReconciliation: reconDocs[0]
        ? {
            status: String(reconDocs[0].status ?? 'OPEN'),
            discrepancyReason: reconDocs[0].reason ? String(reconDocs[0].reason) : null,
          }
        : null,
    });

    const linesByEntry = new Map<string, typeof ledgerLineDocs>();
    for (const l of ledgerLineDocs) {
      const eid = String(l.entryId ?? '');
      const arr = linesByEntry.get(eid) ?? [];
      arr.push(l);
      linesByEntry.set(eid, arr);
    }

    const ledgerEntries: LedgerEntryRecord[] = ledgerEntryDocs.map((e) => {
      const eid = String(e.entryId ?? e._id ?? '');
      const lines = (linesByEntry.get(eid) ?? []).map((l) => ({
        accountCode: String(l.accountCode ?? ''),
        ownerType: String(l.ownerType ?? 'PLATFORM'),
        ownerId: String(l.ownerId ?? ''),
        direction: (l.direction === 'DEBIT' ? 'DEBIT' : 'CREDIT') as 'DEBIT' | 'CREDIT',
        amountPaise: String(l.amountPaise ?? '0'),
      }));
      let debit = 0n;
      let credit = 0n;
      for (const l of lines) {
        const amt = BigInt(l.amountPaise || '0');
        if (l.direction === 'DEBIT') debit += amt;
        else credit += amt;
      }
      return {
        entryId: eid,
        bookingId: e.bookingId ? String(e.bookingId) : null,
        eventType: String(e.eventType ?? ''),
        reason: String(e.reason ?? ''),
        currency: String(e.currency ?? 'INR'),
        totalDebitPaise: debit.toString(),
        totalCreditPaise: credit.toString(),
        balanced: debit === credit,
        createdAt: String(e.createdAt ?? new Date().toISOString()),
        lines,
      };
    });

    const mode: 'test' | 'live' =
      target.providerMode === 'live' || String(target.providerOrderId ?? '').startsWith('order_live_')
        ? 'live'
        : 'test';
    const bStatus = String(b?.status ?? 'UNKNOWN');

    return {
      payment: {
        attemptId: String(target.attemptId),
        bookingId,
        brandId: String(b?.brandId ?? target.brandId ?? ''),
        brandName: String(b?.brandName ?? 'Brand'),
        creatorId: String(b?.creatorId ?? target.creatorId ?? ''),
        creatorName: String(b?.creatorName ?? 'Creator'),
        quotedTotalPaise: quote.brandTotalPayablePaise,
        amountPaise: String(target.amountPaise ?? '0'),
        currency: String(target.currency ?? quote.currency),
        mode,
        status: String(target.status ?? 'INITIATED'),
        fundsProtectionStatus: target.fundsProtectionStatus ? String(target.fundsProtectionStatus) : null,
        deliveryEligible: blocker.deliveryEligible,
        settlementStatus: ['SETTLED', 'RELEASED'].includes(bStatus) ? bStatus : null,
        providerOrderId: target.providerOrderId ? String(target.providerOrderId) : null,
        providerPaymentId: target.providerPaymentId ? String(target.providerPaymentId) : null,
        receiptNumber: target.receiptNumber ? String(target.receiptNumber) : null,
        createdAt: String(target.createdAt ?? new Date().toISOString()),
      },
      bookingStatus: bStatus,
      blocker,
      attempts,
      webhookEvents: webhookDocs.map((w) => ({
        eventId: String(w.eventId ?? w._id ?? ''),
        eventType: String(w.eventType ?? ''),
        status: String(w.status ?? 'PROCESSED'),
        receivedAt: String(w.receivedAt ?? w.createdAt ?? new Date().toISOString()),
      })),
      reconciliation: reconDocs.map((r) => ({
        itemId: String(r.itemId ?? r._id ?? ''),
        status: String(r.status ?? 'OPEN'),
        expectedState: String(r.expectedState ?? 'CAPTURED_AND_HELD'),
        observedState: String(r.observedState ?? r.status ?? 'DISCREPANCY'),
        discrepancyReason: r.reason ? String(r.reason) : null,
        checkedAt: String(r.updatedAt ?? r.createdAt ?? new Date().toISOString()),
      })),
      ledgerEntries,
      receipt: {
        receiptNumber: target.receiptNumber ? String(target.receiptNumber) : null,
        artifactAvailable: Boolean(target.receiptObjectKey || target.receiptNumber),
        taxInvoiceStatus: 'NOT_CONFIGURED',
        taxInvoiceReason:
          'Tax invoice unavailable: pending CA-approved GST/SAC tax configuration and invoice numbering.',
      },
    };
  }

  async listLedgerEntries(params: {
    q?: string;
    bookingId?: string;
    accountCode?: string;
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (params.bookingId) filter.bookingId = params.bookingId;
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [{ entryId: regex }, { bookingId: regex }, { eventType: regex }, { reason: regex }];
    }

    const col = this.paymentsDb.collection('pay_ledger_entries');
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    const entryIds = docs.map((d) => String(d.entryId ?? d._id ?? ''));
    const lineDocs = entryIds.length
      ? await this.paymentsDb
          .collection('pay_ledger_lines')
          .find({ entryId: { $in: entryIds } })
          .toArray()
      : [];

    const linesByEntry = new Map<string, typeof lineDocs>();
    for (const l of lineDocs) {
      const eid = String(l.entryId ?? '');
      const arr = linesByEntry.get(eid) ?? [];
      arr.push(l);
      linesByEntry.set(eid, arr);
    }

    let items: LedgerEntryRecord[] = docs.map((e) => {
      const eid = String(e.entryId ?? e._id ?? '');
      const lines = (linesByEntry.get(eid) ?? []).map((l) => ({
        accountCode: String(l.accountCode ?? ''),
        ownerType: String(l.ownerType ?? 'PLATFORM'),
        ownerId: String(l.ownerId ?? ''),
        direction: (l.direction === 'DEBIT' ? 'DEBIT' : 'CREDIT') as 'DEBIT' | 'CREDIT',
        amountPaise: String(l.amountPaise ?? '0'),
      }));
      let debit = 0n;
      let credit = 0n;
      for (const l of lines) {
        const amt = BigInt(l.amountPaise || '0');
        if (l.direction === 'DEBIT') debit += amt;
        else credit += amt;
      }
      return {
        entryId: eid,
        bookingId: e.bookingId ? String(e.bookingId) : null,
        eventType: String(e.eventType ?? ''),
        reason: String(e.reason ?? ''),
        currency: String(e.currency ?? 'INR'),
        totalDebitPaise: debit.toString(),
        totalCreditPaise: credit.toString(),
        balanced: debit === credit,
        createdAt: String(e.createdAt ?? new Date().toISOString()),
        lines,
      };
    });

    if (params.accountCode) {
      items = items.filter((e) => e.lines.some((l) => l.accountCode === params.accountCode));
    }

    return { items, total, page: params.page, limit: params.limit };
  }

  async listReconciliationItems(params: {
    status?: string;
    exceptionType?: string;
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (params.status) filter.status = params.status;
    if (params.exceptionType) filter.exceptionType = params.exceptionType;

    const col = this.paymentsDb.collection('pay_reconciliation_items');
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ updatedAt: -1, createdAt: -1 })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    const items: ReconciliationItemRecord[] = docs.map((r) => ({
      itemId: String(r.itemId ?? r._id ?? ''),
      bookingId: r.bookingId ? String(r.bookingId) : null,
      attemptId: r.attemptId ? String(r.attemptId) : null,
      exceptionType: String(r.exceptionType ?? r.kind ?? 'PAYMENT_MISMATCH'),
      status: (['OPEN', 'ACKNOWLEDGED', 'RESOLVED'].includes(String(r.status))
        ? String(r.status)
        : 'OPEN') as ReconciliationItemRecord['status'],
      expectedState: String(r.expectedState ?? 'CAPTURED_AND_HELD'),
      observedState: String(r.observedState ?? r.status ?? 'DISCREPANCY'),
      discrepancyReason: r.reason ? String(r.reason) : null,
      assignedToStaffId: r.assignedToStaffId ? String(r.assignedToStaffId) : null,
      assignedToName: r.assignedToName ? String(r.assignedToName) : null,
      lastCheckedAt: String(r.updatedAt ?? r.createdAt ?? new Date().toISOString()),
      history: Array.isArray(r.history) ? r.history : [],
    }));

    return { items, total, page: params.page, limit: params.limit };
  }

  async applyReconciliationAction(input: {
    itemId: string;
    action: 'RECHECK' | 'ACKNOWLEDGE' | 'RESOLVE';
    reason: string;
    actorStaffId: string;
  }) {
    const col = this.paymentsDb.collection('pay_reconciliation_items');
    const existing = await col.findOne({ $or: [{ itemId: input.itemId }, { _id: input.itemId as never }] });
    if (!existing) return { ok: false as const, code: 'NOT_FOUND' as const };

    const nowIso = new Date().toISOString();
    const nextStatus: ReconciliationItemRecord['status'] =
      input.action === 'ACKNOWLEDGE'
        ? 'ACKNOWLEDGED'
        : input.action === 'RESOLVE'
        ? 'RESOLVED'
        : (existing.status as ReconciliationItemRecord['status']) ?? 'OPEN';
    const histEntry = {
      id: `rec_${Date.now()}`,
      action: input.action,
      actorStaffId: input.actorStaffId,
      reason: input.reason,
      createdAt: nowIso,
    };

    const nextHistory = [histEntry, ...(Array.isArray(existing.history) ? existing.history : [])].slice(0, 30);
    await col.updateOne(
      { _id: existing._id },
      { $set: { status: nextStatus, updatedAt: nowIso, history: nextHistory } }
    );
    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `RECONCILIATION_${input.action}`,
      targetType: 'pay_reconciliation_item',
      targetId: input.itemId,
      reason: input.reason,
    });

    return {
      ok: true as const,
      item: {
        itemId: String(existing.itemId ?? existing._id ?? input.itemId),
        bookingId: existing.bookingId ? String(existing.bookingId) : null,
        attemptId: existing.attemptId ? String(existing.attemptId) : null,
        exceptionType: String(existing.exceptionType ?? existing.kind ?? 'PAYMENT_MISMATCH'),
        status: nextStatus,
        expectedState: String(existing.expectedState ?? 'CAPTURED_AND_HELD'),
        observedState: String(existing.observedState ?? existing.status ?? 'DISCREPANCY'),
        discrepancyReason: existing.reason ? String(existing.reason) : null,
        assignedToStaffId: existing.assignedToStaffId ? String(existing.assignedToStaffId) : null,
        assignedToName: existing.assignedToName ? String(existing.assignedToName) : null,
        lastCheckedAt: nowIso,
        history: nextHistory,
      },
    };
  }

  async listReceipts(params: {
    q?: string;
    mode?: 'test' | 'live';
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {
      $or: [
        { status: { $in: ['CAPTURED', 'CAPTURED_NO_ROUTE'] } },
        { receiptNumber: { $exists: true, $ne: null } },
      ],
    };
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$and = [
        { $or: [{ receiptNumber: regex }, { attemptId: regex }, { bookingId: regex }] },
      ];
    }

    const col = this.paymentsDb.collection('pay_payment_attempts');
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    let items: ReceiptDocumentRecord[] = docs.map((d) => {
      const mode: 'test' | 'live' =
        d.providerMode === 'live' || String(d.providerOrderId ?? '').startsWith('order_live_')
          ? 'live'
          : 'test';
      return {
        receiptNumber: d.receiptNumber ? String(d.receiptNumber) : null,
        attemptId: String(d.attemptId),
        bookingId: String(d.bookingId ?? ''),
        amountPaise: String(d.amountPaise ?? '0'),
        currency: String(d.currency ?? 'INR'),
        mode,
        issuedAt: String(d.receiptGeneratedAt ?? d.createdAt ?? new Date().toISOString()),
        artifactAvailable: Boolean(d.receiptObjectKey || d.receiptNumber),
        taxInvoiceStatus: 'NOT_CONFIGURED',
        taxInvoiceReason:
          'Tax invoice unavailable: pending CA-approved GST/SAC tax configuration and invoice numbering.',
      };
    });

    if (params.mode) {
      items = items.filter((i) => i.mode === params.mode);
    }

    return { items, total, page: params.page, limit: params.limit };
  }

  async listFinanceApprovals(params: {
    status?: string;
    actionType?: string;
    page: number;
    limit: number;
  }) {
    const filter: Record<string, unknown> = {};
    if (params.status) filter.status = params.status;
    if (params.actionType) filter.actionType = params.actionType;

    const col = this.adminDb.collection<FinanceApprovalRecord>('finance_approval_requests');
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    return { items: docs, total, page: params.page, limit: params.limit };
  }

  async applyFinanceApprovalDecision(input: {
    requestId: string;
    decision: 'APPROVE' | 'REJECT';
    reason: string;
    expectedVersion: number;
    expectedAmountPaise: string;
    actorStaffId: string;
  }) {
    const col = this.adminDb.collection<FinanceApprovalRecord>('finance_approval_requests');
    const req = await col.findOne({ requestId: input.requestId });
    if (!req) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Approval request not found.' };
    }
    if (req.requestedByStaffId === input.actorStaffId) {
      return {
        ok: false as const,
        code: 'MAKER_CHECKER_VIOLATION' as const,
        detail: 'Maker-checker violation: requester cannot approve or reject their own financial request.',
      };
    }
    if (
      req.version !== input.expectedVersion ||
      req.amountPaise !== input.expectedAmountPaise ||
      req.status !== 'PENDING'
    ) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: 'Approval request changed or was already decided concurrently.',
        latest: req,
      };
    }
    if (input.decision === 'APPROVE' && req.capabilityStatus !== 'AVAILABLE') {
      return {
        ok: false as const,
        code: 'CAPABILITY_BLOCKED' as const,
        detail: req.capabilityDetail,
        latest: req,
      };
    }

    const nextStatus: FinanceApprovalRecord['status'] =
      input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
    const nextHistory = [
      {
        id: `fa_${Date.now()}`,
        decision: input.decision,
        actorStaffId: input.actorStaffId,
        reason: input.reason,
        createdAt: new Date().toISOString(),
      },
      ...(req.history ?? []),
    ];

    const updated = await col.findOneAndUpdate(
      {
        requestId: input.requestId,
        version: input.expectedVersion,
        amountPaise: input.expectedAmountPaise,
        status: 'PENDING',
      },
      {
        $set: {
          status: nextStatus,
          version: req.version + 1,
          history: nextHistory,
        },
      },
      { returnDocument: 'after' }
    );

    if (!updated) {
      const latest = await col.findOne({ requestId: input.requestId });
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: 'Approval request was decided concurrently.',
        latest: latest ?? undefined,
      };
    }

    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `FINANCE_APPROVAL_${input.decision}`,
      targetType: 'finance_approval_request',
      targetId: input.requestId,
      reason: input.reason,
      metadata: {
        actionType: req.actionType,
        amountPaise: req.amountPaise,
        bookingId: req.bookingId,
      },
    });

    return { ok: true as const, request: updated };
  }

  private async ensureDisputeCaseState(disputeDoc: Record<string, unknown>) {
    const disputeId = String(disputeDoc.disputeId);
    const col = this.adminDb.collection<Record<string, unknown>>('dispute_cases');
    const existing = await col.findOne({ disputeId });
    if (existing) return existing;

    const now = new Date().toISOString();
    const created: Record<string, unknown> = {
      disputeId,
      bookingId: String(disputeDoc.bookingId ?? ''),
      category: String(disputeDoc.category ?? disputeDoc.reason ?? 'DELIVERABLE_DISPUTE'),
      version: 1,
      assignedToStaffId: null,
      assignedToName: null,
      proposedOutcome: null,
      proposedAmountPaise: null,
      proposedReason: null,
      proposedByStaffId: null,
      proposedByName: null,
      approvedByStaffId: null,
      approvedByName: null,
      financeApprovalRequestId: null,
      internalNotes: [],
      participantMessages: [],
      history: [
        {
          id: `dhist_${crypto.randomUUID().slice(0, 8)}`,
          action: 'DISPUTE_OPENED',
          actorStaffId: null,
          actorName: null,
          fromStatus: null,
          toStatus: String(disputeDoc.status ?? 'OPEN'),
          reason: disputeDoc.reason ? String(disputeDoc.reason) : null,
          createdAt: String(disputeDoc.createdAt ?? now),
        },
      ],
      createdAt: String(disputeDoc.createdAt ?? now),
      updatedAt: String(disputeDoc.updatedAt ?? now),
    };
    await col.insertOne(created);
    return created;
  }

  async listDisputes(params: {
    q?: string;
    status?: string;
    category?: string;
    assignee?: string;
    bookingId?: string;
    page: number;
    limit: number;
  }): Promise<{ items: DisputeQueueItem[]; total: number; page: number; limit: number }> {
    const filter: Record<string, unknown> = {};
    if (params.status) filter.status = params.status;
    if (params.bookingId) filter.bookingId = params.bookingId;

    const rawDisputes = await this.paymentsDb
      .collection('pay_disputes')
      .find(filter)
      .sort({ updatedAt: -1 })
      .limit(200)
      .toArray();

    const disputeIds = rawDisputes.map((d) => String(d.disputeId));
    const bookingIds = [...new Set(rawDisputes.map((d) => String(d.bookingId)).filter(Boolean))];
    const brandIds = [...new Set(rawDisputes.map((d) => String(d.brandId)).filter(Boolean))];
    const creatorIds = [...new Set(rawDisputes.map((d) => String(d.creatorId)).filter(Boolean))];

    const [caseDocs, bookingDocs, brandDocs, creatorDocs] = await Promise.all([
      disputeIds.length > 0
        ? this.adminDb.collection('dispute_cases').find({ disputeId: { $in: disputeIds } }).toArray()
        : Promise.resolve([]),
      bookingIds.length > 0
        ? this.paymentsDb.collection('pay_bookings').find({ bookingId: { $in: bookingIds } }).toArray()
        : Promise.resolve([]),
      brandIds.length > 0
        ? this.identityDb.collection('brand_profiles').find({ userId: { $in: brandIds } }).toArray()
        : Promise.resolve([]),
      creatorIds.length > 0
        ? this.identityDb.collection('creator_profiles').find({ userId: { $in: creatorIds } }).toArray()
        : Promise.resolve([]),
    ]);

    const caseMap = new Map(caseDocs.map((c) => [String(c.disputeId), c]));
    const bookingMap = new Map(bookingDocs.map((b) => [String(b.bookingId), b]));
    const brandMap = new Map(brandDocs.map((b) => [String(b.userId), b]));
    const creatorMap = new Map(creatorDocs.map((c) => [String(c.userId), c]));

    let mapped: DisputeQueueItem[] = rawDisputes.map((d) => {
      const c = caseMap.get(String(d.disputeId));
      const brand = brandMap.get(String(d.brandId));
      const creator = creatorMap.get(String(d.creatorId));
      const status = String(d.status ?? 'OPEN');
      const category = String(c?.category ?? d.reason ?? 'DISPUTE');
      const assignedToStaffId = c?.assignedToStaffId ? String(c.assignedToStaffId) : null;
      const assignedToName = c?.assignedToName ? String(c.assignedToName) : null;

      return {
        disputeId: String(d.disputeId),
        bookingId: String(d.bookingId),
        brandId: String(d.brandId),
        brandName: brand?.companyName ? String(brand.companyName) : String(d.brandId),
        creatorId: String(d.creatorId),
        creatorName: creator?.displayName ? String(creator.displayName) : String(d.creatorId),
        category,
        status,
        assignedToStaffId,
        assignedToName,
        proposedOutcome: c?.proposedOutcome ? String(c.proposedOutcome) : null,
        financeApprovalRequestId: c?.financeApprovalRequestId ? String(c.financeApprovalRequestId) : null,
        lastActivityAt: String(c?.updatedAt ?? d.updatedAt ?? d.createdAt ?? new Date().toISOString()),
        createdAt: String(d.createdAt ?? new Date().toISOString()),
      };
    });

    if (params.category) {
      mapped = mapped.filter((m) => m.category === params.category);
    }
    if (params.assignee) {
      if (params.assignee === 'UNASSIGNED') {
        mapped = mapped.filter((m) => !m.assignedToStaffId);
      } else {
        mapped = mapped.filter((m) => m.assignedToStaffId === params.assignee);
      }
    }
    if (params.q?.trim()) {
      const q = params.q.trim().toLowerCase();
      mapped = mapped.filter(
        (m) =>
          m.disputeId.toLowerCase().includes(q) ||
          m.bookingId.toLowerCase().includes(q) ||
          m.brandName.toLowerCase().includes(q) ||
          m.creatorName.toLowerCase().includes(q) ||
          m.category.toLowerCase().includes(q)
      );
    }

    const total = mapped.length;
    const start = (params.page - 1) * params.limit;
    return {
      items: mapped.slice(start, start + params.limit),
      total,
      page: params.page,
      limit: params.limit,
    };
  }

  async getDisputeDetail(disputeId: string): Promise<DisputeDetailRecord | null> {
    const d = await this.paymentsDb.collection('pay_disputes').findOne({ disputeId });
    if (!d) return null;

    const c = await this.ensureDisputeCaseState(d as unknown as Record<string, unknown>);
    const [brand, creator, bookingSummary, finReq] = await Promise.all([
      this.identityDb.collection('brand_profiles').findOne({ userId: String(d.brandId) }),
      this.identityDb.collection('creator_profiles').findOne({ userId: String(d.creatorId) }),
      this.getBookingDetail(String(d.bookingId)),
      c.financeApprovalRequestId
        ? this.adminDb
            .collection<FinanceApprovalRecord>('finance_approval_requests')
            .findOne({ requestId: String(c.financeApprovalRequestId) })
        : Promise.resolve(null),
    ]);

    const evidenceAssetIds = Array.isArray(d.evidenceAssetIds) ? d.evidenceAssetIds.map(String) : [];
    const status = String(d.status ?? 'OPEN');

    return {
      disputeId: String(d.disputeId),
      bookingId: String(d.bookingId),
      brandId: String(d.brandId),
      brandName: brand?.companyName ? String(brand.companyName) : String(d.brandId),
      creatorId: String(d.creatorId),
      creatorName: creator?.displayName ? String(creator.displayName) : String(d.creatorId),
      category: String(c.category ?? d.reason ?? 'DISPUTE'),
      reason: String(d.reason ?? ''),
      description: String(d.description ?? ''),
      status,
      version: Number(c.version ?? 1),
      assignedToStaffId: c.assignedToStaffId ? String(c.assignedToStaffId) : null,
      assignedToName: c.assignedToName ? String(c.assignedToName) : null,
      proposedOutcome: (c.proposedOutcome as DisputeDetailRecord['proposedOutcome']) ?? null,
      proposedAmountPaise: c.proposedAmountPaise ? String(c.proposedAmountPaise) : null,
      proposedReason: c.proposedReason ? String(c.proposedReason) : null,
      proposedByStaffId: c.proposedByStaffId ? String(c.proposedByStaffId) : null,
      proposedByName: c.proposedByName ? String(c.proposedByName) : null,
      approvedByStaffId: c.approvedByStaffId ? String(c.approvedByStaffId) : null,
      approvedByName: c.approvedByName ? String(c.approvedByName) : null,
      financeApprovalRequestId: c.financeApprovalRequestId ? String(c.financeApprovalRequestId) : null,
      financeHandoffState: deriveFinanceHandoffState({
        status,
        proposedOutcome: c.proposedOutcome ? String(c.proposedOutcome) : null,
        financeApprovalStatus: finReq?.status ?? null,
        capabilityStatus: finReq?.capabilityStatus ?? null,
      }),
      evidenceAssets: evidenceAssetIds.map((assetId, idx) => ({
        assetId,
        label: `Evidence #${idx + 1} (${assetId})`,
        accessMode: 'PRIVATE_SCOPED' as const,
      })),
      internalNotes: Array.isArray(c.internalNotes) ? (c.internalNotes as DisputeDetailRecord['internalNotes']) : [],
      participantMessages: Array.isArray(c.participantMessages)
        ? (c.participantMessages as DisputeDetailRecord['participantMessages'])
        : [],
      history: Array.isArray(c.history) ? (c.history as DisputeDetailRecord['history']) : [],
      bookingSummary,
      createdAt: String(c.createdAt ?? d.createdAt ?? new Date().toISOString()),
      updatedAt: String(c.updatedAt ?? d.updatedAt ?? new Date().toISOString()),
    };
  }

  async openDisputeFromBooking(input: {
    bookingId: string;
    category: string;
    reason: string;
    description: string;
    actorStaffId: string;
    actorName: string;
  }) {
    const b = await this.paymentsDb.collection('pay_bookings').findOne({ bookingId: input.bookingId });
    if (!b) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Booking not found.' };
    }
    const now = new Date().toISOString();
    const disputeId = `dsp_${crypto.randomUUID().slice(0, 12)}`;
    await this.paymentsDb.collection('pay_disputes').insertOne({
      disputeId,
      bookingId: input.bookingId,
      brandId: String(b.brandId ?? ''),
      creatorId: String(b.creatorId ?? ''),
      openedByUserId: input.actorStaffId,
      openedByRole: 'ADMIN',
      reason: input.reason,
      description: input.description,
      evidenceAssetIds: [],
      status: 'OPEN',
      makerAdminId: null,
      checkerAdminId: null,
      resolutionNotes: null,
      resolvedAt: null,
      createdAt: now,
      updatedAt: now,
    });
    await this.adminDb.collection('dispute_cases').insertOne({
      disputeId,
      bookingId: input.bookingId,
      category: input.category,
      version: 1,
      assignedToStaffId: input.actorStaffId,
      assignedToName: input.actorName,
      proposedOutcome: null,
      proposedAmountPaise: null,
      proposedReason: null,
      proposedByStaffId: null,
      proposedByName: null,
      approvedByStaffId: null,
      approvedByName: null,
      financeApprovalRequestId: null,
      internalNotes: [],
      participantMessages: [],
      history: [
        {
          id: `dhist_${crypto.randomUUID().slice(0, 8)}`,
          action: 'DISPUTE_OPENED',
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          fromStatus: null,
          toStatus: 'OPEN',
          reason: input.reason,
          createdAt: now,
        },
      ],
      createdAt: now,
      updatedAt: now,
    });

    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: 'DISPUTE_OPENED',
      targetType: 'pay_dispute',
      targetId: disputeId,
      reason: input.reason,
      metadata: { bookingId: input.bookingId, category: input.category },
    });

    const detail = await this.getDisputeDetail(disputeId);
    return { ok: true as const, dispute: detail! };
  }

  async applyDisputeAction(input: {
    disputeId: string;
    action:
      | 'CLAIM'
      | 'ASSIGN'
      | 'REQUEST_EVIDENCE'
      | 'ADD_NOTE'
      | 'ESCALATE'
      | 'PROPOSE_DECISION'
      | 'APPROVE_DECISION'
      | 'REJECT_PROPOSAL';
    actorStaffId: string;
    actorName: string;
    assignToStaffId?: string;
    proposedOutcome?: 'RESOLVED_RELEASE' | 'RESOLVED_REFUND' | 'RESOLVED_PARTIAL_REFUND' | 'DISMISSED';
    proposedAmountPaise?: string;
    reason?: string;
    note?: string;
    expectedVersion?: number;
  }) {
    const d = await this.paymentsDb.collection('pay_disputes').findOne({ disputeId: input.disputeId });
    if (!d) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Dispute not found.' };
    }
    const c = await this.ensureDisputeCaseState(d as unknown as Record<string, unknown>);
    const currentVersion = Number(c.version ?? 1);
    if (input.expectedVersion !== undefined && input.expectedVersion !== currentVersion) {
      const latest = await this.getDisputeDetail(input.disputeId);
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Dispute version mismatch (expected ${input.expectedVersion}, actual ${currentVersion}).`,
        latest: latest ?? undefined,
      };
    }

    const now = new Date().toISOString();
    let nextStatus = String(d.status ?? 'OPEN');
    const caseUpdates: Record<string, unknown> = {
      version: currentVersion + 1,
      updatedAt: now,
    };

    if (input.action === 'CLAIM') {
      caseUpdates.assignedToStaffId = input.actorStaffId;
      caseUpdates.assignedToName = input.actorName;
      if (nextStatus === 'OPEN') nextStatus = 'UNDER_REVIEW';
    } else if (input.action === 'ASSIGN') {
      if (!input.assignToStaffId?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Assignee is required.' };
      }
      const target = await this.adminDb
        .collection<StaffAccount>('staff_accounts')
        .findOne({ id: input.assignToStaffId.trim() });
      caseUpdates.assignedToStaffId = input.assignToStaffId.trim();
      caseUpdates.assignedToName = target?.displayName ?? input.assignToStaffId.trim();
      if (nextStatus === 'OPEN') nextStatus = 'UNDER_REVIEW';
    } else if (input.action === 'ADD_NOTE') {
      if (!input.note?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Internal note text is required.' };
      }
      const notes = Array.isArray(c.internalNotes) ? [...c.internalNotes] : [];
      notes.push({
        id: `dnote_${crypto.randomUUID().slice(0, 8)}`,
        actorStaffId: input.actorStaffId,
        actorName: input.actorName,
        note: input.note.trim(),
        createdAt: now,
      });
      caseUpdates.internalNotes = notes;
    } else if (input.action === 'REQUEST_EVIDENCE' || input.action === 'ESCALATE') {
      if (!input.reason?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reason is required.' };
      }
      if (nextStatus === 'OPEN') nextStatus = 'UNDER_REVIEW';
    } else if (input.action === 'PROPOSE_DECISION') {
      if (!input.proposedOutcome || !input.reason?.trim()) {
        return {
          ok: false as const,
          code: 'VALIDATION_ERROR' as const,
          detail: 'Outcome and written reason are required to propose a decision.',
        };
      }
      if (
        (input.proposedOutcome === 'RESOLVED_REFUND' ||
          input.proposedOutcome === 'RESOLVED_PARTIAL_REFUND' ||
          input.proposedOutcome === 'RESOLVED_RELEASE') &&
        (!input.proposedAmountPaise || Number(input.proposedAmountPaise) <= 0)
      ) {
        return {
          ok: false as const,
          code: 'VALIDATION_ERROR' as const,
          detail: 'A positive minor-unit amount is required for financial outcomes.',
        };
      }
      caseUpdates.proposedOutcome = input.proposedOutcome;
      caseUpdates.proposedAmountPaise = input.proposedAmountPaise ?? null;
      caseUpdates.proposedReason = input.reason.trim();
      caseUpdates.proposedByStaffId = input.actorStaffId;
      caseUpdates.proposedByName = input.actorName;
      nextStatus = 'UNDER_REVIEW';
    } else if (input.action === 'APPROVE_DECISION') {
      if (!c.proposedOutcome || !c.proposedByStaffId) {
        return {
          ok: false as const,
          code: 'VALIDATION_ERROR' as const,
          detail: 'No proposed decision exists to approve.',
        };
      }
      if (String(c.proposedByStaffId) === input.actorStaffId) {
        return {
          ok: false as const,
          code: 'MAKER_CHECKER_VIOLATION' as const,
          detail: 'Maker-checker enforcement: the proposer cannot approve their own dispute decision.',
        };
      }
      if (!input.reason?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Approval reason is required.' };
      }
      nextStatus = String(c.proposedOutcome);
      caseUpdates.approvedByStaffId = input.actorStaffId;
      caseUpdates.approvedByName = input.actorName;

      if (
        nextStatus === 'RESOLVED_REFUND' ||
        nextStatus === 'RESOLVED_PARTIAL_REFUND' ||
        nextStatus === 'RESOLVED_RELEASE'
      ) {
        const reqId = `fin_dsp_${input.disputeId}_v${currentVersion + 1}`;
        caseUpdates.financeApprovalRequestId = reqId;
        const actionType = nextStatus === 'RESOLVED_RELEASE' ? 'RELEASE' : 'REFUND';
        await this.adminDb.collection('finance_approval_requests').updateOne(
          { requestId: reqId },
          {
            $setOnInsert: {
              requestId: reqId,
              bookingId: String(d.bookingId),
              actionType,
              status: 'PENDING',
              amountPaise: String(c.proposedAmountPaise ?? '0'),
              currency: 'INR',
              reason: `Dispute ${input.disputeId} approved (${nextStatus}): ${input.reason.trim()}`,
              requestedByStaffId: String(c.proposedByStaffId),
              requestedByName: String(c.proposedByName ?? c.proposedByStaffId),
              capabilityStatus: 'PROVIDER_PENDING',
              version: 1,
              history: [
                {
                  actorStaffId: input.actorStaffId,
                  decision: 'CREATED_FROM_DISPUTE',
                  reason: input.reason.trim(),
                  createdAt: now,
                },
              ],
              createdAt: now,
              updatedAt: now,
            },
          },
          { upsert: true }
        );
      }
    } else if (input.action === 'REJECT_PROPOSAL') {
      if (!c.proposedOutcome || !c.proposedByStaffId) {
        return {
          ok: false as const,
          code: 'VALIDATION_ERROR' as const,
          detail: 'No proposed decision exists to reject.',
        };
      }
      if (String(c.proposedByStaffId) === input.actorStaffId) {
        return {
          ok: false as const,
          code: 'MAKER_CHECKER_VIOLATION' as const,
          detail: 'Maker-checker enforcement: the proposer cannot reject their own proposal as reviewer.',
        };
      }
      if (!input.reason?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Rejection reason is required.' };
      }
      caseUpdates.proposedOutcome = null;
      caseUpdates.proposedAmountPaise = null;
      caseUpdates.proposedReason = null;
      caseUpdates.proposedByStaffId = null;
      caseUpdates.proposedByName = null;
      nextStatus = 'UNDER_REVIEW';
    }

    const history = Array.isArray(c.history) ? [...c.history] : [];
    history.push({
      id: `dhist_${crypto.randomUUID().slice(0, 8)}`,
      action: input.action,
      actorStaffId: input.actorStaffId,
      actorName: input.actorName,
      fromStatus: String(d.status ?? 'OPEN'),
      toStatus: nextStatus,
      reason: input.reason?.trim() ?? input.note?.trim() ?? null,
      createdAt: now,
    });
    caseUpdates.history = history;

    const updatedCase = await this.adminDb.collection('dispute_cases').findOneAndUpdate(
      { disputeId: input.disputeId, version: currentVersion },
      { $set: caseUpdates },
      { returnDocument: 'after' }
    );
    if (!updatedCase) {
      const latest = await this.getDisputeDetail(input.disputeId);
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: 'Dispute was updated concurrently.',
        latest: latest ?? undefined,
      };
    }

    const disputeUpdates: Record<string, unknown> = { status: nextStatus, updatedAt: now };
    if (input.action === 'PROPOSE_DECISION') disputeUpdates.makerAdminId = input.actorStaffId;
    if (input.action === 'APPROVE_DECISION') {
      disputeUpdates.checkerAdminId = input.actorStaffId;
      disputeUpdates.resolutionNotes = input.reason?.trim() ?? null;
      disputeUpdates.resolvedAt = now;
    }
    await this.paymentsDb.collection('pay_disputes').updateOne(
      { disputeId: input.disputeId },
      { $set: disputeUpdates }
    );

    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `DISPUTE_${input.action}`,
      targetType: 'pay_dispute',
      targetId: input.disputeId,
      reason: input.reason?.trim() ?? input.note?.trim() ?? null,
      metadata: {
        bookingId: String(d.bookingId),
        fromStatus: String(d.status ?? 'OPEN'),
        toStatus: nextStatus,
        financeApprovalRequestId: caseUpdates.financeApprovalRequestId ?? null,
      },
    });

    const detail = await this.getDisputeDetail(input.disputeId);
    return { ok: true as const, dispute: detail! };
  }

  async listSupportTickets(params: {
    actorStaffId: string;
    view?: 'all' | 'assigned' | 'unassigned';
    status?: string;
    q?: string;
    page: number;
    limit: number;
  }): Promise<{ items: SupportTicketItem[]; total: number; page: number; limit: number }> {
    const filter: Record<string, unknown> = {};
    if (params.view === 'assigned') filter.assignedToStaffId = params.actorStaffId;
    if (params.view === 'unassigned') filter.assignedToStaffId = null;
    if (params.status) filter.status = params.status;
    if (params.q?.trim()) {
      const regex = new RegExp(params.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      filter.$or = [
        { ticketId: regex },
        { subject: regex },
        { linkedBookingId: regex },
        { category: regex },
      ];
    }

    const col = this.adminDb.collection<SupportTicketDetail>('support_tickets');
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ lastActivityAt: -1 })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    return {
      items: docs.map((t) => ({
        ticketId: t.ticketId,
        category: t.category,
        priority: t.priority,
        status: t.status,
        subject: t.subject,
        linkedBookingId: t.linkedBookingId,
        linkedBrandId: t.linkedBrandId,
        linkedCreatorId: t.linkedCreatorId,
        linkedDisputeId: t.linkedDisputeId,
        assignedToStaffId: t.assignedToStaffId,
        assignedToName: t.assignedToName,
        lastActivityAt: t.lastActivityAt,
        createdAt: t.createdAt,
      })),
      total,
      page: params.page,
      limit: params.limit,
    };
  }

  async getSupportTicketDetail(ticketId: string): Promise<SupportTicketDetail | null> {
    return this.adminDb.collection<SupportTicketDetail>('support_tickets').findOne({ ticketId });
  }

  async createOrGetSupportTicket(input: {
    bookingId?: string;
    brandId?: string;
    creatorId?: string;
    disputeId?: string;
    subject: string;
    category: string;
    priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    reason: string;
    actorStaffId: string;
    actorName: string;
  }): Promise<{ ticket: SupportTicketDetail; deduplicated: boolean }> {
    const col = this.adminDb.collection<SupportTicketDetail>('support_tickets');
    if (input.bookingId) {
      const existing = await col.findOne({
        linkedBookingId: input.bookingId,
        status: { $ne: 'RESOLVED' },
      });
      if (existing) {
        return { ticket: existing, deduplicated: true };
      }
    }

    const now = new Date().toISOString();
    const ticket: SupportTicketDetail = {
      ticketId: `tkt_${crypto.randomUUID().slice(0, 12)}`,
      category: input.category,
      priority: input.priority ?? 'MEDIUM',
      status: 'OPEN',
      subject: input.subject,
      linkedBookingId: input.bookingId ?? null,
      linkedBrandId: input.brandId ?? null,
      linkedCreatorId: input.creatorId ?? null,
      linkedDisputeId: input.disputeId ?? null,
      assignedToStaffId: null,
      assignedToName: null,
      lastActivityAt: now,
      createdAt: now,
      internalNotes: [
        {
          id: `tnote_${crypto.randomUUID().slice(0, 8)}`,
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          note: input.reason,
          createdAt: now,
        },
      ],
      replies: [],
      history: [
        {
          id: `thist_${crypto.randomUUID().slice(0, 8)}`,
          action: 'TICKET_CREATED',
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          reason: input.reason,
          createdAt: now,
        },
      ],
    };
    await col.insertOne(ticket);
    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: 'SUPPORT_TICKET_CREATED',
      targetType: 'support_ticket',
      targetId: ticket.ticketId,
      reason: input.reason,
      metadata: { linkedBookingId: ticket.linkedBookingId, category: ticket.category },
    });
    return { ticket, deduplicated: false };
  }

  async applySupportTicketAction(input: {
    ticketId: string;
    action: 'CLAIM' | 'ASSIGN' | 'ADD_NOTE' | 'REPLY' | 'RETRY_REPLY' | 'ESCALATE' | 'RESOLVE' | 'REOPEN';
    actorStaffId: string;
    actorName: string;
    assignToStaffId?: string;
    reason?: string;
    note?: string;
    replyText?: string;
    clientReplyId?: string;
    replyId?: string;
    emailSender?: {
      sendSupportReply?: (input: {
        toEmail: string;
        ticketId: string;
        subject: string;
        bodyText: string;
      }) => Promise<{ ok: boolean; transport: string; messageId?: string; errorClass?: string }>;
    };
  }) {
    const col = this.adminDb.collection<SupportTicketDetail>('support_tickets');
    const ticket = await col.findOne({ ticketId: input.ticketId });
    if (!ticket) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Support ticket not found.' };
    }

    const now = new Date().toISOString();
    const updates: Partial<SupportTicketDetail> = { lastActivityAt: now };
    const nextNotes = [...ticket.internalNotes];
    const nextReplies = [...ticket.replies];
    const nextHistory = [...ticket.history];

    if (input.action === 'CLAIM') {
      updates.assignedToStaffId = input.actorStaffId;
      updates.assignedToName = input.actorName;
      if (ticket.status === 'OPEN') updates.status = 'IN_PROGRESS';
    } else if (input.action === 'ASSIGN') {
      if (!input.assignToStaffId?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Assignee is required.' };
      }
      const staff = await this.adminDb
        .collection<StaffAccount>('staff_accounts')
        .findOne({ id: input.assignToStaffId.trim() });
      updates.assignedToStaffId = input.assignToStaffId.trim();
      updates.assignedToName = staff?.displayName ?? input.assignToStaffId.trim();
      if (ticket.status === 'OPEN') updates.status = 'IN_PROGRESS';
    } else if (input.action === 'ADD_NOTE') {
      if (!input.note?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Note is required.' };
      }
      nextNotes.push({
        id: `tnote_${crypto.randomUUID().slice(0, 8)}`,
        actorStaffId: input.actorStaffId,
        actorName: input.actorName,
        note: input.note.trim(),
        createdAt: now,
      });
      updates.internalNotes = nextNotes;
    } else if (input.action === 'REPLY') {
      if (!input.replyText?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reply body is required.' };
      }
      if (input.clientReplyId && nextReplies.some((r) => r.clientReplyId === input.clientReplyId)) {
        return { ok: true as const, ticket };
      }

      const participantId = ticket.linkedBrandId || ticket.linkedCreatorId;
      const participantUser = participantId
        ? await this.identityDb
            .collection('users')
            .findOne({ $or: [{ _id: participantId as never }, { id: participantId }] })
        : null;
      const recipientEmail = participantUser?.email ? String(participantUser.email).trim() : null;

      let deliveryStatus: SupportTicketDetail['replies'][number]['deliveryStatus'] = 'DELIVERY_UNAVAILABLE';
      let providerMessageId: string | null = null;
      let transport: string | null = null;
      let errorDetail: string | null = recipientEmail ? null : 'No participant email on linked record.';

      if (recipientEmail && input.emailSender?.sendSupportReply) {
        const res = await input.emailSender.sendSupportReply({
          toEmail: recipientEmail,
          ticketId: ticket.ticketId,
          subject: ticket.subject,
          bodyText: input.replyText.trim(),
        });
        transport = res.transport;
        providerMessageId = res.messageId ?? null;
        if (res.transport === 'none' || res.transport === 'dev_console') {
          deliveryStatus = 'DELIVERY_UNAVAILABLE';
          errorDetail = 'No outbound email transport configured.';
        } else if (res.ok) {
          deliveryStatus = 'ACCEPTED_BY_PROVIDER';
        } else {
          deliveryStatus = 'FAILED';
          errorDetail = res.errorClass ?? 'Provider rejected reply.';
        }
      }

      nextReplies.push({
        id: `trep_${crypto.randomUUID().slice(0, 8)}`,
        clientReplyId: input.clientReplyId,
        actorStaffId: input.actorStaffId,
        actorName: input.actorName,
        body: input.replyText.trim(),
        deliveryStatus,
        recipientMasked: recipientEmail ? maskEmail(recipientEmail) : null,
        providerMessageId,
        transport,
        errorDetail,
        createdAt: now,
      });
      updates.replies = nextReplies;
      if (ticket.status === 'OPEN') updates.status = 'IN_PROGRESS';
    } else if (input.action === 'RETRY_REPLY') {
      const idx = nextReplies.findIndex((r) => r.id === input.replyId);
      if (idx < 0) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reply not found for retry.' };
      }
      const existing = nextReplies[idx];
      if (existing.deliveryStatus === 'ACCEPTED_BY_PROVIDER' || existing.deliveryStatus === 'DELIVERED') {
        return { ok: true as const, ticket };
      }
      const participantId = ticket.linkedBrandId || ticket.linkedCreatorId;
      const participantUser = participantId
        ? await this.identityDb
            .collection('users')
            .findOne({ $or: [{ _id: participantId as never }, { id: participantId }] })
        : null;
      const recipientEmail = participantUser?.email ? String(participantUser.email).trim() : null;
      if (recipientEmail && input.emailSender?.sendSupportReply) {
        const res = await input.emailSender.sendSupportReply({
          toEmail: recipientEmail,
          ticketId: ticket.ticketId,
          subject: ticket.subject,
          bodyText: existing.body,
        });
        nextReplies[idx] = {
          ...existing,
          deliveryStatus:
            res.transport === 'none' || res.transport === 'dev_console'
              ? 'DELIVERY_UNAVAILABLE'
              : res.ok
              ? 'ACCEPTED_BY_PROVIDER'
              : 'FAILED',
          providerMessageId: res.messageId ?? existing.providerMessageId ?? null,
          transport: res.transport,
          errorDetail: res.ok ? null : res.errorClass ?? 'Retry failed.',
        };
        updates.replies = nextReplies;
      }
    } else if (input.action === 'ESCALATE') {
      if (!input.reason?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Escalation reason is required.' };
      }
      updates.status = 'ESCALATED';
    } else if (input.action === 'RESOLVE') {
      if (!input.reason?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Resolution summary is required.' };
      }
      updates.status = 'RESOLVED';
    } else if (input.action === 'REOPEN') {
      if (!input.reason?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reopen reason is required.' };
      }
      updates.status = 'OPEN';
    }

    nextHistory.push({
      id: `thist_${crypto.randomUUID().slice(0, 8)}`,
      action: input.action,
      actorStaffId: input.actorStaffId,
      actorName: input.actorName,
      reason: input.reason?.trim() ?? input.note?.trim() ?? null,
      createdAt: now,
    });
    updates.history = nextHistory;

    const updated = await col.findOneAndUpdate(
      { ticketId: input.ticketId },
      { $set: updates },
      { returnDocument: 'after' }
    );

    await this.appendAdminAudit({
      actorStaffId: input.actorStaffId,
      action: `SUPPORT_${input.action}`,
      targetType: 'support_ticket',
      targetId: input.ticketId,
      reason: input.reason?.trim() ?? input.note?.trim() ?? null,
      metadata: { status: updates.status ?? ticket.status },
    });

    return { ok: true as const, ticket: updated ?? { ...ticket, ...updates } };
  }

  async listAuditLogs(params: {
    actorRole: string;
    actorStaffId?: string;
    action?: string;
    targetType?: string;
    targetId?: string;
    outcome?: string;
    dateFrom?: string;
    dateTo?: string;
    page: number;
    limit: number;
  }): Promise<{ items: AuditLogQueryItem[]; total: number; page: number; limit: number }> {
    const filter: Record<string, unknown> = {};
    if (params.actorStaffId) filter.actorStaffId = params.actorStaffId;
    if (params.action) {
      filter.action = new RegExp(params.action.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }
    if (params.targetType) filter.targetType = params.targetType;
    if (params.targetId) filter.targetId = params.targetId;
    if (params.outcome) filter.outcome = params.outcome;
    if (params.dateFrom || params.dateTo) {
      const range: Record<string, Date> = {};
      if (params.dateFrom) range.$gte = new Date(params.dateFrom);
      if (params.dateTo) range.$lte = new Date(params.dateTo);
      filter.createdAt = range;
    }

    const col = this.adminDb.collection<StaffAuditLogRecord>('staff_audit_logs');
    const [total, docs] = await Promise.all([
      col.countDocuments(filter),
      col
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((params.page - 1) * params.limit)
        .limit(params.limit)
        .toArray(),
    ]);

    return {
      items: docs.map((l) => {
        const raw = l as unknown as Record<string, unknown>;
        return {
          id: l.id,
          seq: l.seq ?? null,
          actorStaffId: l.actorStaffId ?? null,
          action: l.action,
          targetType: l.targetType,
          targetId: l.targetId,
          outcome: (raw.outcome as AuditLogQueryItem['outcome']) ?? 'SUCCESS',
          reason: l.reason ?? null,
          correlationId: raw.correlationId ? String(raw.correlationId) : null,
          metadata: redactAuditMetadata(l.metadata),
          href: resolveAuditTargetHref(params.actorRole, l.targetType, l.targetId),
          createdAt: l.createdAt instanceof Date ? l.createdAt.toISOString() : String(l.createdAt),
        };
      }),
      total,
      page: params.page,
      limit: params.limit,
    };
  }

  async getSystemHealth(): Promise<{ checkedAt: string; probes: SystemHealthProbe[] }> {
    const checkedAt = new Date().toISOString();
    const probeDb = async (key: string, label: string, db: { command: (cmd: Record<string, unknown>) => Promise<unknown> }): Promise<SystemHealthProbe> => {
      try {
        await db.command({ ping: 1 });
        return { key, label, status: 'HEALTHY', detail: 'MongoDB ping succeeded.', lastCheckedAt: checkedAt };
      } catch (err) {
        return {
          key,
          label,
          status: 'UNAVAILABLE',
          detail: err instanceof Error ? err.message : 'Database ping failed.',
          lastCheckedAt: checkedAt,
        };
      }
    };

    const [idProbe, payProbe, admProbe, openReconCount, lastWebhook] = await Promise.all([
      probeDb('identity_db', 'Identity DB (adzunova_identity)', this.identityDb),
      probeDb('payments_db', 'Payments DB (adzunova_payments)', this.paymentsDb),
      probeDb('admin_db', 'Admin DB (adzunova_admin)', this.adminDb),
      this.paymentsDb.collection('pay_reconciliation_items').countDocuments({ status: 'OPEN' }).catch(() => -1),
      this.paymentsDb
        .collection('pay_webhook_events')
        .find({})
        .sort({ receivedAt: -1 })
        .limit(1)
        .toArray()
        .catch(() => []),
    ]);

    const r2Configured = Boolean(process.env.R2_BUCKET_NAME && process.env.R2_ENDPOINT);
    const emailConfigured = Boolean(process.env.BREVO_API_KEY || process.env.SMTP_HOST);
    const webhookConfigured = Boolean(process.env.RAZORPAY_WEBHOOK_SECRET);

    const probes: SystemHealthProbe[] = [
      idProbe,
      payProbe,
      admProbe,
      {
        key: 'object_storage',
        label: 'Object Storage (Cloudflare R2)',
        status: r2Configured ? 'HEALTHY' : 'UNCONFIGURED',
        detail: r2Configured ? 'R2 bucket and endpoint configured.' : 'R2_BUCKET_NAME or R2_ENDPOINT missing in admin-api env.',
        lastCheckedAt: checkedAt,
      },
      {
        key: 'email_delivery',
        label: 'Transactional Email (Brevo / SMTP)',
        status: emailConfigured ? 'HEALTHY' : 'UNCONFIGURED',
        detail: emailConfigured ? 'Email transport configured.' : 'No BREVO_API_KEY or SMTP_HOST configured.',
        lastCheckedAt: checkedAt,
      },
      {
        key: 'webhooks',
        label: 'Razorpay Webhooks',
        status: !webhookConfigured ? 'UNCONFIGURED' : lastWebhook.length > 0 ? 'HEALTHY' : 'DEGRADED',
        detail: !webhookConfigured
          ? 'RAZORPAY_WEBHOOK_SECRET not set in admin-api env.'
          : lastWebhook.length > 0
            ? `Last event received at ${String(lastWebhook[0].receivedAt ?? checkedAt)}.`
            : 'Webhook secret set; no recorded events yet.',
        lastCheckedAt: checkedAt,
      },
      {
        key: 'reconciliation',
        label: 'Reconciliation Exceptions',
        status: openReconCount < 0 ? 'UNAVAILABLE' : openReconCount > 0 ? 'DEGRADED' : 'HEALTHY',
        detail: openReconCount < 0 ? 'Unable to query pay_reconciliation_items.' : `${openReconCount} open exception(s).`,
        lastCheckedAt: checkedAt,
      },
    ];

    return { checkedAt, probes };
  }
}
