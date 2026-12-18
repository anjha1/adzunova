import crypto from 'node:crypto';
import type { MongoClient } from 'mongodb';
import { hasPermission } from '../auth/rbac';
import type {
  BrandDetailRecord,
  BrandDirectoryItem,
  CreatorDetailRecord,
  CreatorDirectoryItem,
  DashboardSummary,
  GlobalSearchResultItem,
  OpsStore,
  StaffDirectoryResponse,
} from '../domain/ops-store';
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
    const [users, publicProfiles, bookings] = await Promise.all([
      this.identityDb
        .collection('users')
        .find({ $or: [{ _id: { $in: userIds as never[] } }, { id: { $in: userIds } }] })
        .toArray(),
      this.creatorDb.collection('public_profiles').find({ creatorId: { $in: userIds } }).toArray(),
      this.paymentsDb
        .collection('pay_bookings')
        .find({ creatorId: { $in: userIds }, status: { $nin: ['COMPLETED', 'CANCELLED', 'REFUNDED', 'EXPIRED'] } })
        .toArray(),
    ]);

    const userMap = new Map<string, Record<string, unknown>>();
    for (const u of users) userMap.set(String(u._id || u.id), u);
    const pubMap = new Map<string, Record<string, unknown>>();
    for (const p of publicProfiles) pubMap.set(String(p.creatorId), p);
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

      const platforms = Object.keys((c.socialLinks as Record<string, string>) || {});
      if (
        params.platform &&
        !platforms.some((p) => p.toLowerCase() === params.platform?.toLowerCase())
      ) {
        continue;
      }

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
        lastSyncAt: pub?.updatedAt ? new Date(String(pub.updatedAt)).toISOString() : null,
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

    const [u, pub, pkgs, bookings, kyc, auditLogs] = await Promise.all([
      this.identityDb.collection('users').findOne({ $or: [{ _id: userId as never }, { id: userId }] }),
      this.creatorDb.collection('public_profiles').findOne({ creatorId: userId }),
      this.creatorDb.collection('creator_packages').find({ creatorId: userId }).toArray(),
      this.paymentsDb
        .collection('pay_bookings')
        .find({ creatorId: userId })
        .sort({ createdAt: -1 })
        .limit(20)
        .toArray(),
      this.paymentsDb.collection('pay_creator_kyc').findOne({ creatorId: userId }),
      this.adminDb
        .collection<StaffAuditLogRecord>('staff_audit_logs')
        .find({ targetId: userId })
        .sort({ seq: -1 })
        .limit(20)
        .toArray(),
    ]);

    const socialLinks = (c.socialLinks as Record<string, string>) || {};
    const socialAccounts = Object.entries(socialLinks).map(([platform, handle]) => ({
      platform,
      handle: handle || null,
      connectionStatus: handle ? 'LINKED' : 'NOT_CONNECTED',
      followersCount: null,
      engagementRate: null,
      lastSyncedAt: pub?.updatedAt ? new Date(String(pub.updatedAt)).toISOString() : null,
    }));

    const activeBookingsCount = bookings.filter(
      (b) => !['COMPLETED', 'CANCELLED', 'REFUNDED', 'EXPIRED'].includes(String(b.status))
    ).length;

    return {
      overview: {
        userId,
        displayName: String(c.displayName || 'Creator'),
        handle: pub?.slug ? String(pub.slug) : null,
        category: String(c.category || 'Creator'),
        country: String(c.country || 'Not provided'),
        accountStatus: String(u?.status || 'ACTIVE'),
        profileStatus: String(c.profileStatus || 'DRAFT'),
        storefrontVisibility: pub ? String(pub.visibility || 'PUBLIC') : null,
        connectedPlatforms: Object.keys(socialLinks),
        lastSyncAt: pub?.updatedAt ? new Date(String(pub.updatedAt)).toISOString() : null,
        activeBookingsCount,
        createdAt: c.createdAt ? new Date(String(c.createdAt)).toISOString() : new Date().toISOString(),
        maskedEmail: maskEmail(String(u?.email || 'unknown@unknown')),
        bio: c.bio ? String(c.bio) : null,
        location: c.location ? String(c.location) : null,
        kycStatus: kyc?.status ? String(kyc.status) : null,
      },
      socialAccounts,
      storefront: {
        slug: pub?.slug ? String(pub.slug) : null,
        headline: pub?.headline ? String(pub.headline) : null,
        packagesCount: pkgs.length,
        packages: pkgs.map((p) => ({
          id: String(p.id || p._id),
          title: String(p.title || 'Package'),
          pricePaise: String(p.pricePaise ?? '0'),
          status: String(p.status || 'ACTIVE'),
        })),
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
}
