export interface DashboardSummary {
  counts: {
    pendingBrandReviews: number | null;
    pendingCreatorVerifications: number | null;
    pendingStaffInvitations: number | null;
    openApprovalRequests: number | null;
    openDisputes: number | null;
  };
  recentActivity: Array<{
    id: string;
    action: string;
    targetType: string;
    targetId: string;
    actorStaffId?: string | null;
    reason?: string | null;
    createdAt: string;
    href?: string;
  }>;
  dataSourceStatus: {
    identityDb: 'OK' | 'UNAVAILABLE';
    paymentsDb: 'OK' | 'UNAVAILABLE';
    adminDb: 'OK' | 'UNAVAILABLE';
  };
}

export interface GlobalSearchResultItem {
  entityType: 'BRAND' | 'CREATOR' | 'STAFF' | 'BOOKING';
  id: string;
  title: string;
  subtitle: string;
  status: string;
  href: string;
}

export interface BrandDirectoryItem {
  userId: string;
  companyName: string;
  brandName: string | null;
  website: string | null;
  industry: string;
  accountType: string;
  accountStatus: string;
  companyEmailVerified: boolean;
  onboardingCompleted: boolean;
  verificationStatus: string;
  createdAt: string;
  updatedAt: string;
  nextAction: string | null;
}

export interface BrandDetailRecord {
  overview: BrandDirectoryItem & {
    contactName: string;
    country: string;
    companySize: string | null;
    maskedContactEmail: string;
    maskedPan: string | null;
    maskedGstin: string | null;
    maskedCin: string | null;
  };
  bookings: Array<{
    bookingId: string;
    title: string;
    status: string;
    totalPayablePaise: string;
    createdAt: string;
  }>;
  financeSummary: {
    totalBookings: number;
    capturedCount: number;
    capturedTotalPaise: string;
    refundCount: number;
  };
  activity: Array<{
    id: string;
    action: string;
    actorStaffId?: string | null;
    reason?: string | null;
    createdAt: string;
  }>;
}

export interface CreatorDirectoryItem {
  userId: string;
  displayName: string;
  handle: string | null;
  category: string;
  country: string;
  accountStatus: string;
  profileStatus: string;
  storefrontVisibility: string | null;
  connectedPlatforms: string[];
  lastSyncAt: string | null;
  activeBookingsCount: number;
  createdAt: string;
}

export interface CreatorDetailRecord {
  overview: CreatorDirectoryItem & {
    maskedEmail: string;
    bio: string | null;
    location: string | null;
    kycStatus: string | null;
  };
  socialAccounts: Array<{
    platform: string;
    handle: string | null;
    connectionStatus: string;
    followersCount: number | null;
    engagementRate: number | null;
    lastSyncedAt: string | null;
  }>;
  storefront: {
    slug: string | null;
    headline: string | null;
    packagesCount: number;
    packages: Array<{
      id: string;
      title: string;
      pricePaise: string;
      status: string;
    }>;
  };
  bookings: Array<{
    bookingId: string;
    title: string;
    status: string;
    creatorNetPaise: string;
    createdAt: string;
  }>;
  activity: Array<{
    id: string;
    action: string;
    actorStaffId?: string | null;
    reason?: string | null;
    createdAt: string;
  }>;
}

export interface StaffDirectoryResponse {
  staff: Array<{
    id: string;
    maskedEmail: string;
    displayName: string;
    primaryRole: string;
    status: string;
    passkeyCount: number;
    lastLoginAt: string | null;
    createdAt: string;
  }>;
  invitations: Array<{
    id: string;
    maskedEmail: string;
    role: string;
    status: 'AWAITING_APPROVAL' | 'SENT' | 'ACCEPTED' | 'EXPIRED' | 'REVOKED';
    invitedBy: string | null;
    approvedBy: string | null;
    expiresAt: string;
    usedAt: string | null;
    createdAt: string;
  }>;
}

export interface OpsStore {
  getDashboardSummary(role: string): Promise<DashboardSummary>;
  globalSearch(query: string, role: string): Promise<GlobalSearchResultItem[]>;
  listBrands(params: {
    q?: string;
    accountStatus?: string;
    verificationStatus?: string;
    emailVerified?: string;
    onboarding?: string;
    sort?: string;
    page: number;
    limit: number;
  }): Promise<{ items: BrandDirectoryItem[]; total: number; page: number; limit: number }>;
  getBrandDetail(userId: string): Promise<BrandDetailRecord | null>;
  revealBrandSensitiveField(
    userId: string,
    field: 'pan' | 'gstin' | 'cin' | 'contactEmail'
  ): Promise<string | null>;
  applyBrandAction(input: {
    userId: string;
    action: 'REQUEST_INFO' | 'ADD_NOTE' | 'APPROVE_VERIFICATION' | 'RESTRICT' | 'SUSPEND' | 'REINSTATE';
    expectedCurrentStatus?: string;
    reason: string;
    actorStaffId: string;
  }): Promise<{ ok: true; newStatus: string } | { ok: false; code: 'NOT_FOUND' | 'STALE_STATE'; detail: string }>;

  listCreators(params: {
    q?: string;
    accountStatus?: string;
    profileStatus?: string;
    category?: string;
    platform?: string;
    sort?: string;
    page: number;
    limit: number;
  }): Promise<{ items: CreatorDirectoryItem[]; total: number; page: number; limit: number }>;
  getCreatorDetail(userId: string): Promise<CreatorDetailRecord | null>;
  applyCreatorAction(input: {
    userId: string;
    action: 'REQUEST_INFO' | 'ADD_NOTE' | 'VERIFY_PROFILE' | 'MODERATE_PROFILE' | 'RESTRICT' | 'SUSPEND' | 'REINSTATE';
    expectedCurrentStatus?: string;
    reason: string;
    actorStaffId: string;
  }): Promise<{ ok: true; newStatus: string; activeBookingsImpacted: number } | { ok: false; code: 'NOT_FOUND' | 'STALE_STATE'; detail: string }>;

  listPortalStaff(params: {
    q?: string;
    role?: string;
    status?: string;
    invitationState?: string;
  }): Promise<StaffDirectoryResponse>;
  getPortalStaffDetail(staffId: string): Promise<{
    account: {
      id: string;
      maskedEmail: string;
      displayName: string;
      primaryRole: string;
      status: string;
      passkeyCount: number;
      lastLoginAt: string | null;
      createdAt: string;
    };
    activeSessionsCount: number;
    auditHistory: Array<{
      id: string;
      action: string;
      targetType: string;
      targetId: string;
      reason?: string | null;
      createdAt: string;
    }>;
  } | null>;
  findPendingInvitationByEmail(email: string): Promise<boolean>;
  revokeStaffInvitation(invitationId: string, now: Date): Promise<boolean>;
  refreshInvitationExpiry(invitationId: string, newTokenHash: string, newExpiresAt: Date): Promise<{ email: string; role: string } | null>;
  updateStaffRoleAndStatus(input: {
    staffId: string;
    newRole?: string;
    newStatus?: 'ACTIVE' | 'SUSPENDED';
    now: Date;
  }): Promise<{ ok: true; beforeRole: string; beforeStatus: string } | { ok: false }>;
}
