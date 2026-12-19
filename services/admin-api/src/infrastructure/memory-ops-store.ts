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

export interface MemoryBookingSeed {
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  itemTitle: string;
  itemKind?: string;
  quantity?: number;
  deliveryDate?: string;
  brief?: string;
  status: string;
  isFrozen?: boolean;
  freezeReason?: string | null;
  counterRound?: number;
  revisionsUsed?: number;
  feeConfigVersion?: string;
  quoteSnapshot: Record<string, unknown>;
  agreement?: {
    agreementId: string;
    version: number;
    templateVersion: string;
    status: string;
    provider: string;
    brandSignedAt: string | null;
    creatorSignedAt: string | null;
    pdfObjectKey: string | null;
    signedPdfObjectKey: string | null;
  } | null;
  paymentAttempts?: Array<{
    attemptId: string;
    status: string;
    amountPaise: string;
    currency: string;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    fundsProtectionStatus: string | null;
    receiptAvailable: boolean;
    errorMessage: string | null;
    createdAt: string;
  }>;
  reconciliation?: Array<{
    id: string;
    status: string;
    discrepancyReason: string | null;
    checkedAt: string;
  }>;
  deliverables?: Array<{
    submissionId: string;
    kind: string;
    version: number;
    status: string;
    notes: string | null;
    submittedAt: string;
  }>;
  events?: Array<{
    id: string;
    eventType: string;
    actorId: string | null;
    actorRole: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    reason: string | null;
    createdAt: string;
  }>;
  createdAt: Date;
  updatedAt: Date;
}

export class MemoryOpsStore implements OpsStore {
  public brands = new Map<string, MemoryBrandSeed>();
  public creators = new Map<string, MemoryCreatorSeed>();
  public bookings = new Map<string, MemoryBookingSeed>();
  public ledgerEntries = new Map<string, LedgerEntryRecord>();
  public webhookEvents = new Map<string, Array<{ eventId: string; eventType: string; status: string; receivedAt: string }>>();
  public reconciliationItems = new Map<string, ReconciliationItemRecord>();
  public financeApprovals = new Map<string, FinanceApprovalRecord>();
  public disputes = new Map<string, DisputeDetailRecord>();
  public supportTickets = new Map<string, SupportTicketDetail>();
  public verificationCases = new Map<string, VerificationCaseStateRecord>();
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

  private getOrInitBrandCase(b: MemoryBrandSeed): VerificationCaseStateRecord {
    const caseId = `brand:${b.userId}`;
    const existing = this.verificationCases.get(caseId);
    if (existing) return existing;
    const isHighRisk = b.accountType === 'ENTERPRISE' || !b.emailVerified;
    const created: VerificationCaseStateRecord = {
      caseId,
      entityType: 'BRAND',
      entityId: b.userId,
      reviewState: deriveInitialBrandReviewState(b.verificationStatus),
      riskLevel: isHighRisk ? 'HIGH' : 'STANDARD',
      requiresSecondReview: isHighRisk,
      firstReviewerStaffId: null,
      assignedToStaffId: null,
      assignedToName: null,
      version: 1,
      updatedAt: b.updatedAt,
      history: [],
    };
    this.verificationCases.set(caseId, created);
    return created;
  }

  private getOrInitCreatorCase(c: MemoryCreatorSeed): VerificationCaseStateRecord {
    const caseId = `creator:${c.userId}`;
    const existing = this.verificationCases.get(caseId);
    if (existing) return existing;
    const created: VerificationCaseStateRecord = {
      caseId,
      entityType: 'CREATOR',
      entityId: c.userId,
      reviewState: deriveInitialCreatorReviewState(c.profileStatus),
      riskLevel: 'STANDARD',
      requiresSecondReview: false,
      firstReviewerStaffId: null,
      assignedToStaffId: null,
      assignedToName: null,
      version: 1,
      updatedAt: c.createdAt,
      history: [],
    };
    this.verificationCases.set(caseId, created);
    return created;
  }

  private buildAllVerificationRows(actorRole: string): Array<{
    item: VerificationQueueItem;
    submittedAtMs: number;
  }> {
    const canBrands = hasPermission(actorRole, 'brands:read');
    const canCreators = hasPermission(actorRole, 'creators:read');
    const rows: Array<{ item: VerificationQueueItem; submittedAtMs: number }> = [];

    if (canBrands) {
      for (const b of this.brands.values()) {
        const st = this.getOrInitBrandCase(b);
        rows.push({
          submittedAtMs: b.createdAt.getTime(),
          item: {
            caseId: st.caseId,
            entityType: 'BRAND',
            entityId: b.userId,
            applicantName: b.companyName,
            subtitle: b.website || b.industry,
            submittedAt: b.createdAt.toISOString(),
            assignedToStaffId: st.assignedToStaffId,
            assignedToName: st.assignedToName,
            reviewState: st.reviewState,
            riskLevel: st.riskLevel,
            requiresSecondReview: st.requiresSecondReview,
            nextAction: deriveNextActionLabel(st.reviewState, st.assignedToStaffId),
            href: `/verification/${encodeURIComponent(st.caseId)}`,
          },
        });
      }
    }

    if (canCreators) {
      for (const c of this.creators.values()) {
        const st = this.getOrInitCreatorCase(c);
        rows.push({
          submittedAtMs: c.createdAt.getTime(),
          item: {
            caseId: st.caseId,
            entityType: 'CREATOR',
            entityId: c.userId,
            applicantName: c.displayName,
            subtitle: c.handle ? `@${c.handle} · ${c.category}` : c.category,
            submittedAt: c.createdAt.toISOString(),
            assignedToStaffId: st.assignedToStaffId,
            assignedToName: st.assignedToName,
            reviewState: st.reviewState,
            riskLevel: st.riskLevel,
            requiresSecondReview: st.requiresSecondReview,
            nextAction: deriveNextActionLabel(st.reviewState, st.assignedToStaffId),
            href: `/verification/${encodeURIComponent(st.caseId)}`,
          },
        });
      }
    }
    return rows;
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
    const allRows = this.buildAllVerificationRows(params.actorRole);

    const isOpen = (s: VerificationReviewState) => s !== 'APPROVED' && s !== 'REJECTED';
    const viewCounts = {
      all: allRows.length,
      assigned: allRows.filter((r) => isOpen(r.item.reviewState) && r.item.assignedToStaffId === params.actorStaffId).length,
      unassigned: allRows.filter((r) => isOpen(r.item.reviewState) && !r.item.assignedToStaffId).length,
      awaiting_evidence: allRows.filter((r) => r.item.reviewState === 'AWAITING_EVIDENCE').length,
      second_review: allRows.filter((r) => r.item.reviewState === 'NEEDS_SECOND_REVIEW').length,
    };

    const q = params.q?.trim().toLowerCase() || '';
    const fromMs = params.submittedFrom ? Date.parse(params.submittedFrom) : NaN;
    const toMs = params.submittedTo ? Date.parse(params.submittedTo) : NaN;

    let filtered = allRows.filter(({ item, submittedAtMs }) => {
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
      const b = this.brands.get(userId);
      if (!b) return null;
      const st = this.getOrInitBrandCase(b);
      const maskedEmail = maskEmail(b.email);
      const maskedPan = maskTaxId(b.pan);
      const maskedGstin = maskTaxId(b.gstin);
      const maskedCin = maskTaxId(b.cin);
      const { signals, evidenceChecklist } = buildBrandVerificationSignals({
        emailVerified: b.emailVerified,
        domainVerified: b.emailVerified,
        website: b.website,
        pan: b.pan,
        gstin: b.gstin,
        cin: b.cin,
        verificationStatus: b.verificationStatus,
        businessVerification: b.verificationStatus === 'VERIFIED',
        maskedEmail,
        maskedPan,
        maskedGstin,
        maskedCin,
      });

      return {
        caseId: st.caseId,
        entityType: 'BRAND',
        entityId: b.userId,
        applicantName: b.companyName,
        subtitle: `${b.industry} · ${b.country}`,
        reviewState: st.reviewState,
        riskLevel: st.riskLevel,
        requiresSecondReview: st.requiresSecondReview,
        firstReviewerStaffId: st.firstReviewerStaffId,
        assignedToStaffId: st.assignedToStaffId,
        assignedToName: st.assignedToName,
        submittedAt: b.createdAt.toISOString(),
        updatedAt: st.updatedAt.toISOString(),
        version: st.version,
        entityHref: `/brands/${b.userId}`,
        signals,
        evidenceChecklist,
        maskedMetadata: {
          contactEmail: maskedEmail,
          pan: maskedPan,
          gstin: maskedGstin,
          cin: maskedCin,
        },
        history: st.history,
      };
    }

    if (caseId.startsWith('creator:')) {
      if (!hasPermission(actorRole, 'creators:read')) return null;
      const userId = caseId.slice('creator:'.length);
      const c = this.creators.get(userId);
      if (!c) return null;
      const st = this.getOrInitCreatorCase(c);
      const maskedEmail = maskEmail(c.email);
      const { signals, evidenceChecklist } = buildCreatorVerificationSignals({
        emailVerified: true,
        onboardingCompleted: c.profileStatus !== 'DRAFT',
        profileStatus: c.profileStatus,
        socialCount: c.socialAccounts.length,
        kycStatus: c.kycStatus,
        maskedEmail,
      });

      return {
        caseId: st.caseId,
        entityType: 'CREATOR',
        entityId: c.userId,
        applicantName: c.displayName,
        subtitle: `${c.category} · ${c.country}`,
        reviewState: st.reviewState,
        riskLevel: st.riskLevel,
        requiresSecondReview: st.requiresSecondReview,
        firstReviewerStaffId: st.firstReviewerStaffId,
        assignedToStaffId: st.assignedToStaffId,
        assignedToName: st.assignedToName,
        submittedAt: c.createdAt.toISOString(),
        updatedAt: st.updatedAt.toISOString(),
        version: st.version,
        entityHref: `/creators/${c.userId}`,
        signals,
        evidenceChecklist,
        maskedMetadata: {
          contactEmail: maskedEmail,
          pan: null,
          gstin: null,
          cin: null,
        },
        history: st.history,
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

    const currentDetail = await this.getVerificationCaseDetail(input.caseId, input.actorRole);
    if (!currentDetail) {
      return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Case not found.' };
    }
    const current = this.verificationCases.get(input.caseId)!;

    if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Case was updated concurrently (current state: ${current.reviewState}, version: ${current.version}).`,
        latest: currentDetail,
      };
    }

    let assignToName: string | null = null;
    if (input.action === 'ASSIGN' && input.assignToStaffId) {
      const targetStaff = await this.staffStore.findAccountById(input.assignToStaffId);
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

    this.verificationCases.set(input.caseId, transition.next);

    if (transition.domainStatusSync) {
      if (isBrand) {
        const b = this.brands.get(current.entityId);
        if (b) {
          b.verificationStatus =
            transition.domainStatusSync === 'VERIFIED'
              ? 'VERIFIED'
              : transition.domainStatusSync === 'REJECTED'
              ? 'RESTRICTED'
              : 'PENDING';
          b.updatedAt = new Date();
        }
      } else if (isCreator) {
        const c = this.creators.get(current.entityId);
        if (c) {
          c.profileStatus =
            transition.domainStatusSync === 'VERIFIED'
              ? 'VERIFIED'
              : transition.domainStatusSync === 'REJECTED'
              ? 'RESTRICTED'
              : 'CHANGES_REQUESTED';
        }
      }
    }

    await this.staffStore.appendAuditLog({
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
    const q = params.q?.trim().toLowerCase() || '';
    const fromMs = params.dateFrom ? Date.parse(params.dateFrom) : NaN;
    const toMs = params.dateTo ? Date.parse(params.dateTo) : NaN;

    let rows = Array.from(this.bookings.values()).filter((b) => {
      if (params.status && b.status !== params.status) return false;
      if (params.brandId && b.brandId !== params.brandId) return false;
      if (params.creatorId && b.creatorId !== params.creatorId) return false;
      if (!Number.isNaN(fromMs) && b.createdAt.getTime() < fromMs) return false;
      if (!Number.isNaN(toMs) && b.createdAt.getTime() > toMs) return false;
      if (q) {
        const hay = `${b.bookingId} ${b.brandId} ${b.brandName} ${b.creatorId} ${b.creatorName} ${b.itemTitle}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    rows = rows.sort((a, b) =>
      params.sort === 'updated_asc'
        ? a.updatedAt.getTime() - b.updatedAt.getTime()
        : b.updatedAt.getTime() - a.updatedAt.getTime()
    );

    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    const items: BookingDirectoryItem[] = rows.slice(start, start + params.limit).map((b) => {
      const quote = parseQuotePaise(b.quoteSnapshot);
      const latestAttempt = b.paymentAttempts?.[0] ?? null;
      const captured =
        latestAttempt && (latestAttempt.status === 'CAPTURED' || latestAttempt.status === 'CAPTURED_NO_ROUTE')
          ? latestAttempt.amountPaise
          : null;
      return {
        bookingId: b.bookingId,
        brandId: b.brandId,
        brandName: b.brandName,
        creatorId: b.creatorId,
        creatorName: b.creatorName,
        itemTitle: b.itemTitle,
        status: b.status,
        agreementStatus: b.agreement?.status ?? null,
        paymentStatus: latestAttempt?.status ?? null,
        fundsProtectionStatus: latestAttempt?.fundsProtectionStatus ?? null,
        quotedTotalPaise: quote.brandTotalPayablePaise,
        capturedAmountPaise: captured,
        creatorNetPaise: quote.creatorNetPaise,
        currency: quote.currency,
        lastActivityAt: b.updatedAt.toISOString(),
        createdAt: b.createdAt.toISOString(),
      };
    });

    return { items, total, page: params.page, limit: params.limit };
  }

  async getBookingDetail(bookingId: string): Promise<BookingDetailRecord | null> {
    const b = this.bookings.get(bookingId);
    if (!b) return null;

    const quote = parseQuotePaise(b.quoteSnapshot);
    const agreement = b.agreement
      ? {
          ...b.agreement,
          hasOriginalPdf: Boolean(b.agreement.pdfObjectKey),
          hasSignedPdf: Boolean(b.agreement.signedPdfObjectKey),
        }
      : null;
    const paymentAttempts = b.paymentAttempts ?? [];
    const reconciliation = b.reconciliation ?? [];
    const deliverables = b.deliverables ?? [];

    const blocker = deriveBookingBlockerSummary({
      bookingStatus: b.status,
      isFrozen: b.isFrozen,
      freezeReason: b.freezeReason,
      agreement: b.agreement ?? null,
      latestAttempt: paymentAttempts[0] ?? null,
      latestDeliverable: deliverables[0] ?? null,
      latestReconciliation: reconciliation[0] ?? null,
    });

    const bookingEvents = (b.events ?? []).map((e) => ({
      ...e,
      source: 'BOOKING_EVENT' as const,
    }));
    const adminEvents = this.staffStore.auditLogs
      .filter((l) => l.targetType === 'pay_booking' && l.targetId === bookingId)
      .map((l) => ({
        id: l.id,
        source: 'ADMIN_AUDIT' as const,
        eventType: l.action,
        actorId: l.actorStaffId ?? null,
        actorRole: 'STAFF',
        fromStatus: null,
        toStatus: null,
        reason: l.reason ?? null,
        createdAt: l.createdAt.toISOString(),
      }));

    const timeline = [...bookingEvents, ...adminEvents].sort((a, z) =>
      a.createdAt.localeCompare(z.createdAt)
    );

    return {
      overview: {
        bookingId: b.bookingId,
        brandId: b.brandId,
        brandName: b.brandName,
        creatorId: b.creatorId,
        creatorName: b.creatorName,
        itemTitle: b.itemTitle,
        itemKind: b.itemKind ?? 'PACKAGE',
        quantity: b.quantity ?? 1,
        deliveryDate: b.deliveryDate ?? b.createdAt.toISOString(),
        brief: b.brief ?? '',
        status: b.status,
        isFrozen: Boolean(b.isFrozen),
        freezeReason: b.freezeReason ?? null,
        counterRound: b.counterRound ?? 0,
        revisionsUsed: b.revisionsUsed ?? 0,
        feeConfigVersion: b.feeConfigVersion ?? 'default',
        createdAt: b.createdAt.toISOString(),
        updatedAt: b.updatedAt.toISOString(),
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
    const b = this.bookings.get(input.bookingId);
    if (!b) return { ok: false as const, code: 'NOT_FOUND' as const };
    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: `BOOKING_${input.action}`,
      targetType: 'pay_booking',
      targetId: input.bookingId,
      reason: input.reason,
      metadata: { bookingStatus: b.status },
    });
    if (input.action === 'ESCALATE_SUPPORT') {
      const actor = await this.staffStore.findAccountById(input.actorStaffId);
      await this.createOrGetSupportTicket({
        bookingId: b.bookingId,
        brandId: b.brandId,
        creatorId: b.creatorId,
        subject: `Booking Escalation: ${b.itemTitle}`,
        category: 'BOOKING_ESCALATION',
        priority: 'HIGH',
        reason: input.reason,
        actorStaffId: input.actorStaffId,
        actorName: actor?.displayName ?? input.actorStaffId,
      });
    }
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
    const q = params.q?.trim().toLowerCase() || '';
    const fromMs = params.dateFrom ? Date.parse(params.dateFrom) : NaN;
    const toMs = params.dateTo ? Date.parse(params.dateTo) : NaN;

    const rows: PaymentDirectoryItem[] = [];
    for (const b of this.bookings.values()) {
      const quote = parseQuotePaise(b.quoteSnapshot);
      for (const att of b.paymentAttempts ?? []) {
        const mode: 'test' | 'live' =
          att.providerOrderId?.startsWith('order_live_') ? 'live' : 'test';
        if (params.status && att.status !== params.status) continue;
        if (
          params.fundsProtectionStatus &&
          (att.fundsProtectionStatus ?? 'NONE') !== params.fundsProtectionStatus
        ) {
          continue;
        }
        if (params.mode && mode !== params.mode) continue;
        const attMs = Date.parse(att.createdAt);
        if (!Number.isNaN(fromMs) && attMs < fromMs) continue;
        if (!Number.isNaN(toMs) && attMs > toMs) continue;
        if (q) {
          const hay = `${att.attemptId} ${b.bookingId} ${b.brandName} ${b.creatorName} ${att.providerOrderId ?? ''} ${att.providerPaymentId ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        rows.push({
          attemptId: att.attemptId,
          bookingId: b.bookingId,
          brandId: b.brandId,
          brandName: b.brandName,
          creatorId: b.creatorId,
          creatorName: b.creatorName,
          quotedTotalPaise: quote.brandTotalPayablePaise,
          amountPaise: att.amountPaise,
          currency: att.currency,
          mode,
          status: att.status,
          fundsProtectionStatus: att.fundsProtectionStatus,
          deliveryEligible:
            att.fundsProtectionStatus === 'HELD' ||
            ['FUNDS_SECURED', 'IN_PROGRESS', 'COMPLETED', 'RELEASED', 'SETTLED'].includes(b.status),
          settlementStatus: ['SETTLED', 'RELEASED'].includes(b.status) ? b.status : null,
          providerOrderId: att.providerOrderId,
          providerPaymentId: att.providerPaymentId,
          receiptNumber: att.receiptAvailable ? `RCPT-${att.attemptId}` : null,
          createdAt: att.createdAt,
        });
      }
    }

    rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    return { items: rows.slice(start, start + params.limit), total, page: params.page, limit: params.limit };
  }

  async getPaymentDetail(paymentId: string): Promise<PaymentDetailRecord | null> {
    for (const b of this.bookings.values()) {
      const attempts = b.paymentAttempts ?? [];
      const target = attempts.find(
        (a) => a.attemptId === paymentId || a.providerPaymentId === paymentId || a.providerOrderId === paymentId
      );
      if (!target) continue;

      const quote = parseQuotePaise(b.quoteSnapshot);
      const mode: 'test' | 'live' =
        target.providerOrderId?.startsWith('order_live_') ? 'live' : 'test';
      const blocker = deriveBookingBlockerSummary({
        bookingStatus: b.status,
        isFrozen: b.isFrozen,
        freezeReason: b.freezeReason,
        agreement: b.agreement ?? null,
        latestAttempt: target,
        latestDeliverable: b.deliverables?.[0] ?? null,
        latestReconciliation: b.reconciliation?.[0] ?? null,
      });

      const ledgerEntries = Array.from(this.ledgerEntries.values()).filter(
        (e) => e.bookingId === b.bookingId
      );
      const reconciliation = Array.from(this.reconciliationItems.values())
        .filter((r) => r.bookingId === b.bookingId || r.attemptId === target.attemptId)
        .map((r) => ({
          itemId: r.itemId,
          status: r.status,
          expectedState: r.expectedState,
          observedState: r.observedState,
          discrepancyReason: r.discrepancyReason,
          checkedAt: r.lastCheckedAt,
        }));

      return {
        payment: {
          attemptId: target.attemptId,
          bookingId: b.bookingId,
          brandId: b.brandId,
          brandName: b.brandName,
          creatorId: b.creatorId,
          creatorName: b.creatorName,
          quotedTotalPaise: quote.brandTotalPayablePaise,
          amountPaise: target.amountPaise,
          currency: target.currency,
          mode,
          status: target.status,
          fundsProtectionStatus: target.fundsProtectionStatus,
          deliveryEligible: blocker.deliveryEligible,
          settlementStatus: ['SETTLED', 'RELEASED'].includes(b.status) ? b.status : null,
          providerOrderId: target.providerOrderId,
          providerPaymentId: target.providerPaymentId,
          receiptNumber: target.receiptAvailable ? `RCPT-${target.attemptId}` : null,
          createdAt: target.createdAt,
        },
        bookingStatus: b.status,
        blocker,
        attempts,
        webhookEvents: this.webhookEvents.get(b.bookingId) ?? [],
        reconciliation,
        ledgerEntries,
        receipt: {
          receiptNumber: target.receiptAvailable ? `RCPT-${target.attemptId}` : null,
          artifactAvailable: target.receiptAvailable,
          taxInvoiceStatus: 'NOT_CONFIGURED',
          taxInvoiceReason:
            'Tax invoice unavailable: pending CA-approved GST/SAC tax configuration and invoice numbering.',
        },
      };
    }
    return null;
  }

  async listLedgerEntries(params: {
    q?: string;
    bookingId?: string;
    accountCode?: string;
    page: number;
    limit: number;
  }) {
    const q = params.q?.trim().toLowerCase() || '';
    let rows = Array.from(this.ledgerEntries.values()).filter((e) => {
      if (params.bookingId && e.bookingId !== params.bookingId) return false;
      if (params.accountCode && !e.lines.some((l) => l.accountCode === params.accountCode)) return false;
      if (q) {
        const hay = `${e.entryId} ${e.bookingId ?? ''} ${e.eventType} ${e.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    rows = rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    return { items: rows.slice(start, start + params.limit), total, page: params.page, limit: params.limit };
  }

  async listReconciliationItems(params: {
    status?: string;
    exceptionType?: string;
    page: number;
    limit: number;
  }) {
    let rows = Array.from(this.reconciliationItems.values()).filter((r) => {
      if (params.status && r.status !== params.status) return false;
      if (params.exceptionType && r.exceptionType !== params.exceptionType) return false;
      return true;
    });
    rows = rows.sort((a, b) => b.lastCheckedAt.localeCompare(a.lastCheckedAt));
    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    return { items: rows.slice(start, start + params.limit), total, page: params.page, limit: params.limit };
  }

  async applyReconciliationAction(input: {
    itemId: string;
    action: 'RECHECK' | 'ACKNOWLEDGE' | 'RESOLVE';
    reason: string;
    actorStaffId: string;
  }) {
    const item = this.reconciliationItems.get(input.itemId);
    if (!item) return { ok: false as const, code: 'NOT_FOUND' as const };
    const nowIso = new Date().toISOString();
    const nextStatus: ReconciliationItemRecord['status'] =
      input.action === 'ACKNOWLEDGE'
        ? 'ACKNOWLEDGED'
        : input.action === 'RESOLVE'
        ? 'RESOLVED'
        : item.status;

    const updated: ReconciliationItemRecord = {
      ...item,
      status: nextStatus,
      lastCheckedAt: nowIso,
      history: [
        {
          id: `rec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          action: input.action,
          actorStaffId: input.actorStaffId,
          reason: input.reason,
          createdAt: nowIso,
        },
        ...item.history,
      ],
    };
    this.reconciliationItems.set(input.itemId, updated);
    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: `RECONCILIATION_${input.action}`,
      targetType: 'pay_reconciliation_item',
      targetId: input.itemId,
      reason: input.reason,
    });
    return { ok: true as const, item: updated };
  }

  async listReceipts(params: {
    q?: string;
    mode?: 'test' | 'live';
    page: number;
    limit: number;
  }) {
    const q = params.q?.trim().toLowerCase() || '';
    const rows: ReceiptDocumentRecord[] = [];
    for (const b of this.bookings.values()) {
      for (const att of b.paymentAttempts ?? []) {
        if (att.status !== 'CAPTURED' && att.status !== 'CAPTURED_NO_ROUTE' && !att.receiptAvailable) {
          continue;
        }
        const mode: 'test' | 'live' =
          att.providerOrderId?.startsWith('order_live_') ? 'live' : 'test';
        if (params.mode && mode !== params.mode) continue;
        const receiptNumber = att.receiptAvailable ? `RCPT-${att.attemptId}` : null;
        if (q) {
          const hay = `${receiptNumber ?? ''} ${att.attemptId} ${b.bookingId}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        rows.push({
          receiptNumber,
          attemptId: att.attemptId,
          bookingId: b.bookingId,
          amountPaise: att.amountPaise,
          currency: att.currency,
          mode,
          issuedAt: att.createdAt,
          artifactAvailable: att.receiptAvailable,
          taxInvoiceStatus: 'NOT_CONFIGURED',
          taxInvoiceReason:
            'Tax invoice unavailable: pending CA-approved GST/SAC tax configuration and invoice numbering.',
        });
      }
    }
    rows.sort((a, b) => b.issuedAt.localeCompare(a.issuedAt));
    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    return { items: rows.slice(start, start + params.limit), total, page: params.page, limit: params.limit };
  }

  async listFinanceApprovals(params: {
    status?: string;
    actionType?: string;
    page: number;
    limit: number;
  }) {
    let rows = Array.from(this.financeApprovals.values()).filter((r) => {
      if (params.status && r.status !== params.status) return false;
      if (params.actionType && r.actionType !== params.actionType) return false;
      return true;
    });
    rows = rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    return { items: rows.slice(start, start + params.limit), total, page: params.page, limit: params.limit };
  }

  async applyFinanceApprovalDecision(input: {
    requestId: string;
    decision: 'APPROVE' | 'REJECT';
    reason: string;
    expectedVersion: number;
    expectedAmountPaise: string;
    actorStaffId: string;
  }) {
    const req = this.financeApprovals.get(input.requestId);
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
    if (req.version !== input.expectedVersion || req.amountPaise !== input.expectedAmountPaise) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: 'Approval request changed or was already decided concurrently.',
        latest: req,
      };
    }
    if (req.status !== 'PENDING') {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Request is already in ${req.status} state.`,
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

    const updated: FinanceApprovalRecord = {
      ...req,
      status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
      version: req.version + 1,
      history: [
        {
          id: `fa_${Date.now()}`,
          decision: input.decision,
          actorStaffId: input.actorStaffId,
          reason: input.reason,
          createdAt: new Date().toISOString(),
        },
        ...req.history,
      ],
    };
    this.financeApprovals.set(input.requestId, updated);
    await this.staffStore.appendAuditLog({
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

  async listDisputes(params: {
    q?: string;
    status?: string;
    category?: string;
    assignee?: string;
    bookingId?: string;
    page: number;
    limit: number;
  }) {
    const q = params.q?.trim().toLowerCase() || '';
    let rows = Array.from(this.disputes.values()).filter((d) => {
      if (params.status && d.status !== params.status) return false;
      if (params.category && d.category !== params.category) return false;
      if (params.bookingId && d.bookingId !== params.bookingId) return false;
      if (params.assignee === 'unassigned' && d.assignedToStaffId !== null) return false;
      if (params.assignee && params.assignee !== 'unassigned' && d.assignedToStaffId !== params.assignee) return false;
      if (q) {
        const hay = `${d.disputeId} ${d.bookingId} ${d.brandName} ${d.creatorName} ${d.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    rows = rows.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    const items: DisputeQueueItem[] = rows.slice(start, start + params.limit).map((d) => ({
      disputeId: d.disputeId,
      bookingId: d.bookingId,
      brandId: d.brandId,
      brandName: d.brandName,
      creatorId: d.creatorId,
      creatorName: d.creatorName,
      category: d.category,
      status: d.status,
      assignedToStaffId: d.assignedToStaffId,
      assignedToName: d.assignedToName,
      proposedOutcome: d.proposedOutcome,
      financeApprovalRequestId: d.financeApprovalRequestId,
      lastActivityAt: d.updatedAt,
      createdAt: d.createdAt,
    }));
    return { items, total, page: params.page, limit: params.limit };
  }

  async getDisputeDetail(disputeId: string): Promise<DisputeDetailRecord | null> {
    const d = this.disputes.get(disputeId);
    if (!d) return null;
    const bookingSummary = await this.getBookingDetail(d.bookingId);
    const finReq = d.financeApprovalRequestId
      ? this.financeApprovals.get(d.financeApprovalRequestId) ?? null
      : null;
    return {
      ...d,
      bookingSummary,
      financeHandoffState: deriveFinanceHandoffState({
        status: d.status,
        proposedOutcome: d.proposedOutcome,
        financeApprovalStatus: finReq?.status ?? null,
        capabilityStatus: finReq?.capabilityStatus ?? null,
      }),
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
    const b = this.bookings.get(input.bookingId);
    if (!b) return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Booking not found.' };

    for (const existing of this.disputes.values()) {
      if (existing.bookingId === input.bookingId && ['OPEN', 'UNDER_REVIEW'].includes(existing.status)) {
        return { ok: true as const, dispute: (await this.getDisputeDetail(existing.disputeId))! };
      }
    }

    const nowIso = new Date().toISOString();
    const disputeId = `dsp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    b.isFrozen = true;
    b.freezeReason = input.reason;

    const record: DisputeDetailRecord = {
      disputeId,
      bookingId: b.bookingId,
      brandId: b.brandId,
      brandName: b.brandName,
      creatorId: b.creatorId,
      creatorName: b.creatorName,
      category: input.category,
      reason: input.reason,
      description: input.description,
      status: 'OPEN',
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
      financeHandoffState: 'DECISION_PENDING',
      evidenceAssets: [],
      internalNotes: [],
      participantMessages: [],
      history: [
        {
          id: `dh_${Date.now()}`,
          action: 'OPEN_DISPUTE',
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          fromStatus: null,
          toStatus: 'OPEN',
          reason: input.reason,
          createdAt: nowIso,
        },
      ],
      bookingSummary: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.disputes.set(disputeId, record);
    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: 'DISPUTE_OPENED',
      targetType: 'pay_dispute',
      targetId: disputeId,
      reason: input.reason,
      metadata: { bookingId: b.bookingId },
    });
    return { ok: true as const, dispute: (await this.getDisputeDetail(disputeId))! };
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
    const d = this.disputes.get(input.disputeId);
    if (!d) return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Dispute not found.' };

    if (input.expectedVersion !== undefined && input.expectedVersion !== d.version) {
      return {
        ok: false as const,
        code: 'STALE_STATE' as const,
        detail: `Dispute changed concurrently (current status: ${d.status}, v${d.version}).`,
        latest: (await this.getDisputeDetail(d.disputeId))!,
      };
    }

    const nowIso = new Date().toISOString();
    const updated: DisputeDetailRecord = { ...d, version: d.version + 1, updatedAt: nowIso };
    const fromStatus = d.status;

    if (input.action === 'CLAIM') {
      updated.assignedToStaffId = input.actorStaffId;
      updated.assignedToName = input.actorName;
      if (updated.status === 'OPEN') updated.status = 'UNDER_REVIEW';
    } else if (input.action === 'ASSIGN') {
      if (!input.assignToStaffId) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'assignToStaffId required.' };
      }
      const target = await this.staffStore.findAccountById(input.assignToStaffId);
      updated.assignedToStaffId = input.assignToStaffId;
      updated.assignedToName = target?.displayName ?? input.assignToStaffId;
      if (updated.status === 'OPEN') updated.status = 'UNDER_REVIEW';
    } else if (input.action === 'ADD_NOTE') {
      if (!input.note?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Note is required.' };
      }
      updated.internalNotes = [
        {
          id: `dn_${Date.now()}`,
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          note: input.note.trim(),
          createdAt: nowIso,
        },
        ...updated.internalNotes,
      ];
    } else if (input.action === 'REQUEST_EVIDENCE' || input.action === 'ESCALATE') {
      if (!input.reason?.trim() || input.reason.trim().length < 5) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reason (min 5 chars) required.' };
      }
      updated.status = 'UNDER_REVIEW';
    } else if (input.action === 'PROPOSE_DECISION') {
      if (!input.proposedOutcome || !input.reason?.trim() || input.reason.trim().length < 5) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Outcome and reason (min 5 chars) required.' };
      }
      const booking = this.bookings.get(d.bookingId);
      const quote = parseQuotePaise(booking?.quoteSnapshot);
      const defaultAmt =
        input.proposedOutcome === 'RESOLVED_RELEASE'
          ? quote.creatorNetPaise
          : quote.brandTotalPayablePaise;
      updated.status = 'UNDER_REVIEW';
      updated.proposedOutcome = input.proposedOutcome;
      updated.proposedAmountPaise = input.proposedAmountPaise ?? defaultAmt;
      updated.proposedReason = input.reason.trim();
      updated.proposedByStaffId = input.actorStaffId;
      updated.proposedByName = input.actorName;
    } else if (input.action === 'REJECT_PROPOSAL') {
      if (!input.reason?.trim() || input.reason.trim().length < 5) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reason (min 5 chars) required.' };
      }
      updated.proposedOutcome = null;
      updated.proposedAmountPaise = null;
      updated.proposedReason = null;
      updated.proposedByStaffId = null;
      updated.proposedByName = null;
    } else if (input.action === 'APPROVE_DECISION') {
      if (!updated.proposedOutcome || !updated.proposedByStaffId) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'No proposed decision to approve.' };
      }
      if (updated.proposedByStaffId === input.actorStaffId) {
        return {
          ok: false as const,
          code: 'MAKER_CHECKER_VIOLATION' as const,
          detail: 'Dispute maker-checker violation: proposer cannot approve their own decision.',
        };
      }
      updated.status = updated.proposedOutcome;
      updated.approvedByStaffId = input.actorStaffId;
      updated.approvedByName = input.actorName;

      if (
        ['RESOLVED_REFUND', 'RESOLVED_PARTIAL_REFUND', 'RESOLVED_RELEASE'].includes(
          updated.proposedOutcome
        )
      ) {
        const reqId = `fin_dsp_${updated.disputeId}_v${updated.version}`;
        if (!updated.financeApprovalRequestId && !this.financeApprovals.has(reqId)) {
          const booking = this.bookings.get(updated.bookingId);
          const attempt = booking?.paymentAttempts?.[0];
          const actionType: 'REFUND' | 'RELEASE' =
            updated.proposedOutcome === 'RESOLVED_RELEASE' ? 'RELEASE' : 'REFUND';
          this.financeApprovals.set(reqId, {
            requestId: reqId,
            actionType,
            bookingId: updated.bookingId,
            paymentId: attempt?.attemptId ?? null,
            amountPaise: updated.proposedAmountPaise ?? '0',
            currency: 'INR',
            requestedByStaffId: updated.proposedByStaffId,
            requestedByName: updated.proposedByName ?? updated.proposedByStaffId,
            status: 'PENDING',
            version: 1,
            reason: `Dispute ${updated.disputeId} (${updated.proposedOutcome}): ${updated.proposedReason ?? input.reason ?? ''}`,
            maskedDestination:
              actionType === 'REFUND' ? 'Original Brand Payment Method' : 'Creator Route/Bank Account',
            capabilityStatus: attempt?.providerPaymentId ? 'AVAILABLE' : 'CAPABILITY_PENDING',
            capabilityDetail: attempt?.providerPaymentId
              ? 'Ready for Finance Approver sign-off'
              : 'No captured provider payment reference linked.',
            createdAt: nowIso,
            history: [],
          });
          updated.financeApprovalRequestId = reqId;
        }
      }
    }

    updated.history = [
      {
        id: `dh_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        action: input.action,
        actorStaffId: input.actorStaffId,
        actorName: input.actorName,
        fromStatus,
        toStatus: updated.status,
        reason: input.reason ?? input.note ?? null,
        createdAt: nowIso,
      },
      ...updated.history,
    ];

    this.disputes.set(updated.disputeId, updated);
    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: `DISPUTE_${input.action}`,
      targetType: 'pay_dispute',
      targetId: updated.disputeId,
      reason: input.reason ?? input.note ?? null,
      metadata: {
        bookingId: updated.bookingId,
        fromStatus,
        toStatus: updated.status,
        financeApprovalRequestId: updated.financeApprovalRequestId,
      },
    });
    return { ok: true as const, dispute: (await this.getDisputeDetail(updated.disputeId))! };
  }

  async listSupportTickets(params: {
    actorStaffId: string;
    view?: 'all' | 'assigned' | 'unassigned';
    status?: string;
    q?: string;
    page: number;
    limit: number;
  }) {
    const q = params.q?.trim().toLowerCase() || '';
    let rows = Array.from(this.supportTickets.values()).filter((t) => {
      if (params.view === 'assigned' && t.assignedToStaffId !== params.actorStaffId) return false;
      if (params.view === 'unassigned' && t.assignedToStaffId !== null) return false;
      if (params.status && t.status !== params.status) return false;
      if (q) {
        const hay = `${t.ticketId} ${t.subject} ${t.linkedBookingId ?? ''} ${t.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    rows = rows.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    return { items: rows.slice(start, start + params.limit), total, page: params.page, limit: params.limit };
  }

  async getSupportTicketDetail(ticketId: string): Promise<SupportTicketDetail | null> {
    return this.supportTickets.get(ticketId) ?? null;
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
  }) {
    if (input.bookingId) {
      for (const t of this.supportTickets.values()) {
        if (t.linkedBookingId === input.bookingId && t.status !== 'RESOLVED') {
          return { ticket: t, deduplicated: true };
        }
      }
    }
    const nowIso = new Date().toISOString();
    const ticketId = `tkt_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const ticket: SupportTicketDetail = {
      ticketId,
      category: input.category,
      priority: input.priority ?? 'HIGH',
      status: 'OPEN',
      subject: input.subject,
      linkedBookingId: input.bookingId ?? null,
      linkedBrandId: input.brandId ?? null,
      linkedCreatorId: input.creatorId ?? null,
      linkedDisputeId: input.disputeId ?? null,
      assignedToStaffId: null,
      assignedToName: null,
      lastActivityAt: nowIso,
      createdAt: nowIso,
      internalNotes: [
        {
          id: `tn_${Date.now()}`,
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          note: input.reason,
          createdAt: nowIso,
        },
      ],
      replies: [],
      history: [
        {
          id: `th_${Date.now()}`,
          action: 'CREATED',
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          reason: input.reason,
          createdAt: nowIso,
        },
      ],
    };
    this.supportTickets.set(ticketId, ticket);
    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: 'SUPPORT_TICKET_CREATED',
      targetType: 'support_ticket',
      targetId: ticketId,
      reason: input.reason,
      metadata: { bookingId: input.bookingId ?? null },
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
    const t = this.supportTickets.get(input.ticketId);
    if (!t) return { ok: false as const, code: 'NOT_FOUND' as const, detail: 'Ticket not found.' };

    const nowIso = new Date().toISOString();
    const updated: SupportTicketDetail = { ...t, lastActivityAt: nowIso };
    if (input.action === 'CLAIM') {
      updated.assignedToStaffId = input.actorStaffId;
      updated.assignedToName = input.actorName;
      if (updated.status === 'OPEN') updated.status = 'IN_PROGRESS';
    } else if (input.action === 'ASSIGN') {
      if (!input.assignToStaffId) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'assignToStaffId required.' };
      }
      const target = await this.staffStore.findAccountById(input.assignToStaffId);
      updated.assignedToStaffId = input.assignToStaffId;
      updated.assignedToName = target?.displayName ?? input.assignToStaffId;
      if (updated.status === 'OPEN') updated.status = 'IN_PROGRESS';
    } else if (input.action === 'ADD_NOTE') {
      if (!input.note?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Note required.' };
      }
      updated.internalNotes = [
        {
          id: `tn_${Date.now()}`,
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          note: input.note.trim(),
          createdAt: nowIso,
        },
        ...updated.internalNotes,
      ];
    } else if (input.action === 'REPLY') {
      if (!input.replyText?.trim()) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reply text required.' };
      }
      if (input.clientReplyId) {
        const existing = updated.replies.find((r) => r.clientReplyId === input.clientReplyId);
        if (existing) {
          return { ok: true as const, ticket: t };
        }
      }
      const participantId = t.linkedBrandId || t.linkedCreatorId;
      const brandRec = t.linkedBrandId ? this.brands.get(t.linkedBrandId) : undefined;
      const recipientEmail = brandRec?.email ?? (participantId ? `${participantId}@participant.local` : null);
      let deliveryStatus: SupportTicketDetail['replies'][number]['deliveryStatus'] = 'DELIVERY_UNAVAILABLE';
      let providerMessageId: string | null = null;
      let transport: string | null = null;
      let errorDetail: string | null = null;

      if (recipientEmail && input.emailSender?.sendSupportReply) {
        const res = await input.emailSender.sendSupportReply({
          toEmail: recipientEmail,
          ticketId: t.ticketId,
          subject: t.subject,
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
          errorDetail = res.errorClass ?? 'Provider rejected message.';
        }
      }

      updated.replies = [
        {
          id: `tr_${Date.now()}`,
          clientReplyId: input.clientReplyId,
          actorStaffId: input.actorStaffId,
          actorName: input.actorName,
          body: input.replyText.trim(),
          deliveryStatus,
          recipientMasked: recipientEmail ? maskEmail(recipientEmail) : null,
          providerMessageId,
          transport,
          errorDetail,
          createdAt: nowIso,
        },
        ...updated.replies,
      ];
    } else if (input.action === 'RETRY_REPLY') {
      const idx = updated.replies.findIndex((r) => r.id === input.replyId);
      if (idx < 0) {
        return { ok: false as const, code: 'VALIDATION_ERROR' as const, detail: 'Reply not found for retry.' };
      }
      const existing = updated.replies[idx];
      if (existing.deliveryStatus === 'ACCEPTED_BY_PROVIDER' || existing.deliveryStatus === 'DELIVERED') {
        return { ok: true as const, ticket: t };
      }
      const participantId = t.linkedBrandId || t.linkedCreatorId;
      const brandRec = t.linkedBrandId ? this.brands.get(t.linkedBrandId) : undefined;
      const recipientEmail = brandRec?.email ?? (participantId ? `${participantId}@participant.local` : null);
      if (recipientEmail && input.emailSender?.sendSupportReply) {
        const res = await input.emailSender.sendSupportReply({
          toEmail: recipientEmail,
          ticketId: t.ticketId,
          subject: t.subject,
          bodyText: existing.body,
        });
        const nextStatus: SupportTicketDetail['replies'][number]['deliveryStatus'] =
          res.transport === 'none' || res.transport === 'dev_console'
            ? 'DELIVERY_UNAVAILABLE'
            : res.ok
            ? 'ACCEPTED_BY_PROVIDER'
            : 'FAILED';
        const copy = [...updated.replies];
        copy[idx] = {
          ...existing,
          deliveryStatus: nextStatus,
          providerMessageId: res.messageId ?? existing.providerMessageId ?? null,
          transport: res.transport,
          errorDetail: res.ok ? null : res.errorClass ?? 'Retry failed.',
        };
        updated.replies = copy;
      }
    } else if (input.action === 'ESCALATE') {
      updated.status = 'ESCALATED';
    } else if (input.action === 'RESOLVE') {
      updated.status = 'RESOLVED';
    } else if (input.action === 'REOPEN') {
      updated.status = 'OPEN';
    }

    updated.history = [
      {
        id: `th_${Date.now()}`,
        action: input.action,
        actorStaffId: input.actorStaffId,
        actorName: input.actorName,
        reason: input.reason ?? input.note ?? null,
        createdAt: nowIso,
      },
      ...updated.history,
    ];
    this.supportTickets.set(updated.ticketId, updated);
    await this.staffStore.appendAuditLog({
      actorStaffId: input.actorStaffId,
      action: `SUPPORT_TICKET_${input.action}`,
      targetType: 'support_ticket',
      targetId: updated.ticketId,
      reason: input.reason ?? input.note ?? null,
    });
    return { ok: true as const, ticket: updated };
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
  }) {
    const fromMs = params.dateFrom ? Date.parse(params.dateFrom) : NaN;
    const toMs = params.dateTo ? Date.parse(params.dateTo) : NaN;

    const rows = this.staffStore.auditLogs
      .filter((l) => {
        if (params.actorStaffId && l.actorStaffId !== params.actorStaffId) return false;
        if (params.action && !l.action.toLowerCase().includes(params.action.toLowerCase())) return false;
        if (params.targetType && l.targetType !== params.targetType) return false;
        if (params.targetId && l.targetId !== params.targetId) return false;
        if (!Number.isNaN(fromMs) && l.createdAt.getTime() < fromMs) return false;
        if (!Number.isNaN(toMs) && l.createdAt.getTime() > toMs) return false;
        return true;
      })
      .sort((a, b) => b.seq - a.seq);

    const total = rows.length;
    const start = (params.page - 1) * params.limit;
    const items: AuditLogQueryItem[] = rows.slice(start, start + params.limit).map((l) => ({
      id: l.id,
      seq: l.seq,
      actorStaffId: l.actorStaffId ?? null,
      action: l.action,
      targetType: l.targetType,
      targetId: l.targetId,
      outcome: 'SUCCESS',
      reason: l.reason ?? null,
      correlationId: l.id,
      metadata: redactAuditMetadata(l.metadata),
      href: resolveAuditTargetHref(params.actorRole, l.targetType, l.targetId),
      createdAt: l.createdAt.toISOString(),
    }));
    return { items, total, page: params.page, limit: params.limit };
  }

  async getSystemHealth() {
    const nowIso = new Date().toISOString();
    const probes: SystemHealthProbe[] = [
      {
        key: 'admin_db',
        label: 'Admin Store (In-Memory)',
        status: 'HEALTHY',
        detail: `${this.staffStore.auditLogs.length} audit entries`,
        lastCheckedAt: nowIso,
      },
      {
        key: 'email_otp',
        label: 'Transactional Email (Brevo / SMTP)',
        status: process.env.BREVO_API_KEY || process.env.SMTP_HOST ? 'HEALTHY' : 'UNCONFIGURED',
        detail: process.env.BREVO_API_KEY ? 'Brevo API configured' : 'Email transport not configured in test env',
        lastCheckedAt: nowIso,
      },
      {
        key: 'r2_storage',
        label: 'Object Storage (Cloudflare R2)',
        status: process.env.R2_ENDPOINT ? 'HEALTHY' : 'UNCONFIGURED',
        detail: process.env.R2_ENDPOINT ? 'R2 endpoint configured' : 'R2 endpoint unconfigured in test env',
        lastCheckedAt: nowIso,
      },
      {
        key: 'reconciliation',
        label: 'Reconciliation Exceptions',
        status: Array.from(this.reconciliationItems.values()).some((r) => r.status === 'OPEN')
          ? 'DEGRADED'
          : 'HEALTHY',
        detail: `${Array.from(this.reconciliationItems.values()).filter((r) => r.status === 'OPEN').length} open exception(s)`,
        lastCheckedAt: nowIso,
      },
    ];
    return { checkedAt: nowIso, probes };
  }
}
