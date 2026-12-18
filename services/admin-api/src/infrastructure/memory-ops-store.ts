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
import { maskEmail } from '../notifications/email-otp-service';
import type { MemoryStaffStore } from './memory-staff-store';

export function maskTaxId(raw?: string | null): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (s.length <= 4) return '****';
  return `${s.slice(0, 2)}${'*'.repeat(Math.max(2, s.length - 5))}${s.slice(-3)}`;
}

export interface MemoryBrandSeed {
  userId: string;
  email: string;
  emailVerified: boolean;
  accountStatus: string;
  companyName: string;
  brandName?: string | null;
  website?: string | null;
  industry: string;
  accountType: string;
  contactName: string;
  country: string;
  companySize?: string | null;
  onboardingCompleted: boolean;
  verificationStatus: string;
  pan?: string | null;
  gstin?: string | null;
  cin?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface MemoryCreatorSeed {
  userId: string;
  email: string;
  accountStatus: string;
  displayName: string;
  handle?: string | null;
  category: string;
  country: string;
  bio?: string | null;
  location?: string | null;
  profileStatus: string;
  storefrontVisibility?: string | null;
  kycStatus?: string | null;
  socialAccounts: Array<{
    platform: string;
    handle: string | null;
    connectionStatus: string;
    followersCount: number | null;
    engagementRate: number | null;
    lastSyncedAt: string | null;
  }>;
  packages: Array<{ id: string; title: string; pricePaise: string; status: string }>;
  activeBookingsCount: number;
  createdAt: Date;
}

export class MemoryOpsStore implements OpsStore {
  public brands = new Map<string, MemoryBrandSeed>();
  public creators = new Map<string, MemoryCreatorSeed>();
  public openDisputesCount = 0;

  constructor(private readonly staffStore: MemoryStaffStore) {}

  async getDashboardSummary(role: string): Promise<DashboardSummary> {
    const canBrands = hasPermission(role, 'brands:read');
    const canCreators = hasPermission(role, 'creators:read');
    const canStaff = hasPermission(role, 'staff:read');
    const canDisputes = hasPermission(role, 'disputes:read');
    const canAudit = hasPermission(role, 'audit:read');

    const now = Date.now();
    let pendingBrandReviews = 0;
    for (const b of this.brands.values()) {
      if (b.verificationStatus === 'PENDING') pendingBrandReviews += 1;
    }

    let pendingCreatorVerifications = 0;
    for (const c of this.creators.values()) {
      if (c.profileStatus !== 'VERIFIED') pendingCreatorVerifications += 1;
    }

    let pendingStaffInvitations = 0;
    let openApprovalRequests = 0;
    for (const inv of this.staffStore.invitations.values()) {
      if (!inv.usedAt && inv.expiresAt.getTime() > now) {
        pendingStaffInvitations += 1;
        if (inv.requiresDualApproval && !inv.approvedBy) {
          openApprovalRequests += 1;
        }
      }
    }

    const recentActivity = canAudit
      ? [...this.staffStore.auditLogs]
          .reverse()
          .slice(0, 12)
          .map((l) => ({
            id: l.id,
            action: l.action,
            targetType: l.targetType,
            targetId: l.targetId,
            actorStaffId: l.actorStaffId,
            reason: l.reason,
            createdAt: l.createdAt.toISOString(),
            href:
              l.targetType === 'brand_profile'
                ? `/brands/${l.targetId}`
                : l.targetType === 'creator_profile'
                  ? `/creators/${l.targetId}`
                  : l.targetType === 'staff_account'
                    ? `/staff/${l.targetId}`
                    : undefined,
          }))
      : [];

    return {
      counts: {
        pendingBrandReviews: canBrands ? pendingBrandReviews : null,
        pendingCreatorVerifications: canCreators ? pendingCreatorVerifications : null,
        pendingStaffInvitations: canStaff ? pendingStaffInvitations : null,
        openApprovalRequests: canStaff ? openApprovalRequests : null,
        openDisputes: canDisputes ? this.openDisputesCount : null,
      },
      recentActivity,
      dataSourceStatus: {
        identityDb: 'OK',
        paymentsDb: 'OK',
        adminDb: 'OK',
      },
    };
  }

  async globalSearch(query: string, role: string): Promise<GlobalSearchResultItem[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const results: GlobalSearchResultItem[] = [];

    if (hasPermission(role, 'brands:read')) {
      for (const b of this.brands.values()) {
        if (
          b.companyName.toLowerCase().includes(q) ||
          (b.brandName ?? '').toLowerCase().includes(q) ||
          (b.website ?? '').toLowerCase().includes(q) ||
          b.userId.toLowerCase().includes(q)
        ) {
          results.push({
            entityType: 'BRAND',
            id: b.userId,
            title: b.companyName,
            subtitle: b.website || b.industry,
            status: b.verificationStatus,
            href: `/brands/${b.userId}`,
          });
        }
      }
    }

    if (hasPermission(role, 'creators:read')) {
      for (const c of this.creators.values()) {
        if (
          c.displayName.toLowerCase().includes(q) ||
          (c.handle ?? '').toLowerCase().includes(q) ||
          c.userId.toLowerCase().includes(q)
        ) {
          results.push({
            entityType: 'CREATOR',
            id: c.userId,
            title: c.displayName,
            subtitle: c.handle || c.category,
            status: c.profileStatus,
            href: `/creators/${c.userId}`,
          });
        }
      }
    }

    if (hasPermission(role, 'staff:read')) {
      for (const s of this.staffStore.accounts.values()) {
        if (
          s.displayName.toLowerCase().includes(q) ||
          s.email.toLowerCase().includes(q) ||
          s.id.toLowerCase().includes(q)
        ) {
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
    const q = params.q?.trim().toLowerCase();
    let list: BrandDirectoryItem[] = [];
    for (const b of this.brands.values()) {
      if (q) {
        const match =
          b.companyName.toLowerCase().includes(q) ||
          (b.brandName ?? '').toLowerCase().includes(q) ||
          (b.website ?? '').toLowerCase().includes(q) ||
          b.userId.toLowerCase().includes(q);
        if (!match) continue;
      }
      if (params.accountStatus && b.accountStatus !== params.accountStatus) continue;
      if (params.verificationStatus && b.verificationStatus !== params.verificationStatus) continue;
      if (params.emailVerified === 'true' && !b.emailVerified) continue;
      if (params.emailVerified === 'false' && b.emailVerified) continue;
      if (params.onboarding === 'completed' && !b.onboardingCompleted) continue;
      if (params.onboarding === 'incomplete' && b.onboardingCompleted) continue;

      list.push({
        userId: b.userId,
        companyName: b.companyName,
        brandName: b.brandName ?? null,
        website: b.website ?? null,
        industry: b.industry,
        accountType: b.accountType,
        accountStatus: b.accountStatus,
        companyEmailVerified: b.emailVerified,
        onboardingCompleted: b.onboardingCompleted,
        verificationStatus: b.verificationStatus,
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
        nextAction:
          b.verificationStatus === 'PENDING' ? 'Review verification' : null,
      });
    }

    list = list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = list.length;
    const offset = (params.page - 1) * params.limit;
    return { items: list.slice(offset, offset + params.limit), total, page: params.page, limit: params.limit };
  }

  async getBrandDetail(userId: string): Promise<BrandDetailRecord | null> {
    const b = this.brands.get(userId);
    if (!b) return null;
    const activity = this.staffStore.auditLogs
      .filter((l) => l.targetId === userId)
      .reverse()
      .slice(0, 20)
      .map((l) => ({
        id: l.id,
        action: l.action,
        actorStaffId: l.actorStaffId,
        reason: l.reason,
        createdAt: l.createdAt.toISOString(),
      }));

    return {
      overview: {
        userId: b.userId,
        companyName: b.companyName,
        brandName: b.brandName ?? null,
        website: b.website ?? null,
        industry: b.industry,
        accountType: b.accountType,
        accountStatus: b.accountStatus,
        companyEmailVerified: b.emailVerified,
        onboardingCompleted: b.onboardingCompleted,
        verificationStatus: b.verificationStatus,
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
        nextAction: b.verificationStatus === 'PENDING' ? 'Review verification' : null,
        contactName: b.contactName,
        country: b.country,
        companySize: b.companySize ?? null,
        maskedContactEmail: maskEmail(b.email),
        maskedPan: maskTaxId(b.pan),
        maskedGstin: maskTaxId(b.gstin),
        maskedCin: maskTaxId(b.cin),
      },
      bookings: [],
      financeSummary: {
        totalBookings: 0,
        capturedCount: 0,
        capturedTotalPaise: '0',
        refundCount: 0,
      },
      activity,
    };
  }

  async revealBrandSensitiveField(
    userId: string,
    field: 'pan' | 'gstin' | 'cin' | 'contactEmail'
  ): Promise<string | null> {
    const b = this.brands.get(userId);
    if (!b) return null;
    if (field === 'contactEmail') return b.email;
    return b[field] ?? null;
  }

  async applyBrandAction(input: {
    userId: string;
    action: 'REQUEST_INFO' | 'ADD_NOTE' | 'APPROVE_VERIFICATION' | 'RESTRICT' | 'SUSPEND' | 'REINSTATE';
    expectedCurrentStatus?: string;
    reason: string;
    actorStaffId: string;
  }) {
    const b = this.brands.get(input.userId);
    if (!b) return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Brand not found.' };

    if (input.expectedCurrentStatus && b.accountStatus !== input.expectedCurrentStatus) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Brand status changed to ${b.accountStatus}. Refresh before retrying.`,
      };
    }

    const beforeStatus = b.accountStatus;
    const beforeVerification = b.verificationStatus;

    if (input.action === 'APPROVE_VERIFICATION') b.verificationStatus = 'VERIFIED';
    else if (input.action === 'REQUEST_INFO') b.verificationStatus = 'PENDING';
    else if (input.action === 'RESTRICT') {
      b.accountStatus = 'RESTRICTED_WORK_EMAIL_REQUIRED';
      b.verificationStatus = 'RESTRICTED';
    } else if (input.action === 'SUSPEND') {
      b.accountStatus = 'SUSPENDED';
      b.verificationStatus = 'SUSPENDED';
    } else if (input.action === 'REINSTATE') {
      b.accountStatus = 'ACTIVE';
      if (b.verificationStatus === 'SUSPENDED' || b.verificationStatus === 'RESTRICTED') {
        b.verificationStatus = 'PENDING';
      }
    }
    b.updatedAt = new Date();

    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: `BRAND_${input.action}`,
      targetType: 'brand_profile',
      targetId: b.userId,
      reason: input.reason,
      metadata: {
        beforeStatus,
        afterStatus: b.accountStatus,
        beforeVerification,
        afterVerification: b.verificationStatus,
      },
    });

    return { ok: true as const, newStatus: b.accountStatus };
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
    const q = params.q?.trim().toLowerCase();
    const list: CreatorDirectoryItem[] = [];

    for (const c of this.creators.values()) {
      if (q) {
        const match =
          c.displayName.toLowerCase().includes(q) ||
          (c.handle ?? '').toLowerCase().includes(q) ||
          c.userId.toLowerCase().includes(q);
        if (!match) continue;
      }
      if (params.accountStatus && c.accountStatus !== params.accountStatus) continue;
      if (params.profileStatus && c.profileStatus !== params.profileStatus) continue;
      if (params.category && c.category !== params.category) continue;
      if (
        params.platform &&
        !c.socialAccounts.some((s) => s.platform.toLowerCase() === params.platform?.toLowerCase())
      ) {
        continue;
      }

      const lastSyncAt =
        c.socialAccounts
          .map((s) => s.lastSyncedAt)
          .filter(Boolean)
          .sort()
          .reverse()[0] ?? null;

      list.push({
        userId: c.userId,
        displayName: c.displayName,
        handle: c.handle ?? null,
        category: c.category,
        country: c.country,
        accountStatus: c.accountStatus,
        profileStatus: c.profileStatus,
        storefrontVisibility: c.storefrontVisibility ?? null,
        connectedPlatforms: c.socialAccounts.map((s) => s.platform),
        lastSyncAt,
        activeBookingsCount: c.activeBookingsCount,
        createdAt: c.createdAt.toISOString(),
      });
    }

    const total = list.length;
    const offset = (params.page - 1) * params.limit;
    return { items: list.slice(offset, offset + params.limit), total, page: params.page, limit: params.limit };
  }

  async getCreatorDetail(userId: string): Promise<CreatorDetailRecord | null> {
    const c = this.creators.get(userId);
    if (!c) return null;
    const lastSyncAt =
      c.socialAccounts
        .map((s) => s.lastSyncedAt)
        .filter(Boolean)
        .sort()
        .reverse()[0] ?? null;
    const activity = this.staffStore.auditLogs
      .filter((l) => l.targetId === userId)
      .reverse()
      .slice(0, 20)
      .map((l) => ({
        id: l.id,
        action: l.action,
        actorStaffId: l.actorStaffId,
        reason: l.reason,
        createdAt: l.createdAt.toISOString(),
      }));

    return {
      overview: {
        userId: c.userId,
        displayName: c.displayName,
        handle: c.handle ?? null,
        category: c.category,
        country: c.country,
        accountStatus: c.accountStatus,
        profileStatus: c.profileStatus,
        storefrontVisibility: c.storefrontVisibility ?? null,
        connectedPlatforms: c.socialAccounts.map((s) => s.platform),
        lastSyncAt,
        activeBookingsCount: c.activeBookingsCount,
        createdAt: c.createdAt.toISOString(),
        maskedEmail: maskEmail(c.email),
        bio: c.bio ?? null,
        location: c.location ?? null,
        kycStatus: c.kycStatus ?? null,
      },
      socialAccounts: c.socialAccounts,
      storefront: {
        slug: c.handle ?? null,
        headline: c.bio ?? null,
        packagesCount: c.packages.length,
        packages: c.packages,
      },
      bookings: [],
      activity,
    };
  }

  async applyCreatorAction(input: {
    userId: string;
    action: 'REQUEST_INFO' | 'ADD_NOTE' | 'VERIFY_PROFILE' | 'MODERATE_PROFILE' | 'RESTRICT' | 'SUSPEND' | 'REINSTATE';
    expectedCurrentStatus?: string;
    reason: string;
    actorStaffId: string;
  }) {
    const c = this.creators.get(input.userId);
    if (!c) return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Creator not found.' };

    if (input.expectedCurrentStatus && c.accountStatus !== input.expectedCurrentStatus) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Creator status changed to ${c.accountStatus}. Refresh before retrying.`,
      };
    }

    const beforeStatus = c.accountStatus;
    if (input.action === 'VERIFY_PROFILE') c.profileStatus = 'VERIFIED';
    else if (input.action === 'SUSPEND') c.accountStatus = 'SUSPENDED';
    else if (input.action === 'RESTRICT') c.accountStatus = 'PENDING_VERIFICATION';
    else if (input.action === 'REINSTATE') c.accountStatus = 'ACTIVE';

    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: `CREATOR_${input.action}`,
      targetType: 'creator_profile',
      targetId: c.userId,
      reason: input.reason,
      metadata: {
        beforeStatus,
        afterStatus: c.accountStatus,
        activeBookingsImpacted: c.activeBookingsCount,
      },
    });

    return {
      ok: true as const,
      newStatus: c.accountStatus,
      activeBookingsImpacted: c.activeBookingsCount,
    };
  }

  async listPortalStaff(params: {
    q?: string;
    role?: string;
    status?: string;
    invitationState?: string;
  }): Promise<StaffDirectoryResponse> {
    const q = params.q?.trim().toLowerCase();
    const now = Date.now();
    const staff: StaffDirectoryResponse['staff'] = [];

    for (const s of this.staffStore.accounts.values()) {
      if (q && !s.displayName.toLowerCase().includes(q) && !s.email.toLowerCase().includes(q)) {
        continue;
      }
      if (params.role && s.primaryRole !== params.role) continue;
      if (params.status && s.status !== params.status) continue;
      const passkeyCount = await this.staffStore.countActivePasskeys(s.id);
      staff.push({
        id: s.id,
        maskedEmail: maskEmail(s.email),
        displayName: s.displayName,
        primaryRole: s.primaryRole,
        status: s.status,
        passkeyCount,
        lastLoginAt: s.lastLoginAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
      });
    }

    const invitations: StaffDirectoryResponse['invitations'] = [];
    for (const inv of this.staffStore.invitations.values()) {
      const state: StaffDirectoryResponse['invitations'][number]['status'] = inv.usedAt
        ? 'ACCEPTED'
        : inv.expiresAt.getTime() <= now
          ? 'EXPIRED'
          : inv.requiresDualApproval && !inv.approvedBy
            ? 'AWAITING_APPROVAL'
            : 'SENT';
      if (params.invitationState && state !== params.invitationState) continue;
      if (q && !inv.email.toLowerCase().includes(q)) continue;

      invitations.push({
        id: inv.id,
        maskedEmail: maskEmail(inv.email),
        role: inv.role,
        status: state,
        invitedBy: inv.invitedBy ?? null,
        approvedBy: inv.approvedBy ?? null,
        expiresAt: inv.expiresAt.toISOString(),
        usedAt: inv.usedAt?.toISOString() ?? null,
        createdAt: inv.createdAt.toISOString(),
      });
    }

    return { staff, invitations };
  }

  async getPortalStaffDetail(staffId: string) {
    const s = await this.staffStore.findAccountById(staffId);
    if (!s) return null;
    const passkeyCount = await this.staffStore.countActivePasskeys(staffId);
    const activeSessions = await this.staffStore.listActiveSessions(staffId, new Date());
    const auditHistory = this.staffStore.auditLogs
      .filter((l) => l.actorStaffId === staffId || l.targetId === staffId)
      .reverse()
      .slice(0, 25)
      .map((l) => ({
        id: l.id,
        action: l.action,
        targetType: l.targetType,
        targetId: l.targetId,
        reason: l.reason,
        createdAt: l.createdAt.toISOString(),
      }));

    return {
      account: {
        id: s.id,
        maskedEmail: maskEmail(s.email),
        displayName: s.displayName,
        primaryRole: s.primaryRole,
        status: s.status,
        passkeyCount,
        lastLoginAt: s.lastLoginAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
      },
      activeSessionsCount: activeSessions.length,
      auditHistory,
    };
  }

  async findPendingInvitationByEmail(email: string): Promise<boolean> {
    const now = Date.now();
    for (const inv of this.staffStore.invitations.values()) {
      if (
        inv.email.toLowerCase() === email.toLowerCase() &&
        !inv.usedAt &&
        inv.expiresAt.getTime() > now
      ) {
        return true;
      }
    }
    return false;
  }

  async revokeStaffInvitation(invitationId: string, now: Date): Promise<boolean> {
    const inv = this.staffStore.invitations.get(invitationId);
    if (!inv || inv.usedAt) return false;
    inv.expiresAt = new Date(now.getTime() - 1000);
    return true;
  }

  async refreshInvitationExpiry(
    invitationId: string,
    newTokenHash: string,
    newExpiresAt: Date
  ): Promise<{ email: string; role: string } | null> {
    const inv = this.staffStore.invitations.get(invitationId);
    if (!inv || inv.usedAt) return null;
    inv.tokenHash = newTokenHash;
    inv.expiresAt = newExpiresAt;
    return { email: inv.email, role: inv.role };
  }

  async updateStaffRoleAndStatus(input: {
    staffId: string;
    newRole?: string;
    newStatus?: 'ACTIVE' | 'SUSPENDED';
    now: Date;
  }) {
    const s = await this.staffStore.findAccountById(input.staffId);
    if (!s) return { ok: false as const };
    const beforeRole = s.primaryRole;
    const beforeStatus = s.status;
    if (input.newRole) s.primaryRole = input.newRole;
    if (input.newStatus) s.status = input.newStatus;
    s.updatedAt = input.now;
    if (input.newStatus === 'SUSPENDED') {
      await this.staffStore.revokeAllSessions(s.id, input.now);
    }
    return { ok: true as const, beforeRole, beforeStatus };
  }
}
