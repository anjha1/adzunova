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
  socialAccountsStatus?: 'OK' | 'UNAVAILABLE';
  storefrontStatus?: 'OK' | 'UNAVAILABLE';
  socialAccounts: Array<{
    platform: string;
    handle: string | null;
    channelName?: string | null;
    avatarUrl?: string | null;
    connectionStatus: string;
    verificationStatus?: string;
    followersCount: number | null;
    mediaCount?: number | null;
    viewsCount?: number | null;
    engagementRate: number | null;
    lastSyncedAt: string | null;
    syncTier?: string | null;
    isStale?: boolean;
  }>;
  storefront: {
    slug: string | null;
    headline: string | null;
    visibility?: string | null;
    profileUrl?: string | null;
    availabilityConfigured?: boolean;
    packagesCount: number;
    packages: Array<{
      id: string;
      kind?: 'RATE_CARD' | 'PACKAGE';
      platform?: string | null;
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

export type VerificationReviewState =
  | 'PENDING'
  | 'IN_REVIEW'
  | 'AWAITING_EVIDENCE'
  | 'NEEDS_SECOND_REVIEW'
  | 'APPROVED'
  | 'REJECTED';

export type VerificationQueueView =
  | 'all'
  | 'assigned'
  | 'unassigned'
  | 'awaiting_evidence'
  | 'second_review';

export interface VerificationQueueItem {
  caseId: string;
  entityType: 'BRAND' | 'CREATOR';
  entityId: string;
  applicantName: string;
  subtitle: string;
  submittedAt: string;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  reviewState: VerificationReviewState;
  riskLevel: 'STANDARD' | 'HIGH';
  requiresSecondReview: boolean;
  nextAction: string;
  href: string;
}

export interface VerificationSignal {
  key: string;
  label: string;
  status: 'PASS' | 'PENDING' | 'FAIL' | 'MISSING';
  detail: string;
}

export interface VerificationEvidenceItem {
  key: string;
  label: string;
  status: 'VERIFIED' | 'PENDING' | 'MISSING';
  detail: string;
  revealField?: 'pan' | 'gstin' | 'cin' | 'contactEmail';
}

export interface VerificationCaseHistoryItem {
  id: string;
  action: string;
  actorStaffId: string | null;
  actorName: string | null;
  fromState: VerificationReviewState | null;
  toState: VerificationReviewState | null;
  reason: string | null;
  note: string | null;
  createdAt: string;
}

export interface VerificationCaseDetail {
  caseId: string;
  entityType: 'BRAND' | 'CREATOR';
  entityId: string;
  applicantName: string;
  subtitle: string;
  reviewState: VerificationReviewState;
  riskLevel: 'STANDARD' | 'HIGH';
  requiresSecondReview: boolean;
  firstReviewerStaffId: string | null;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  submittedAt: string;
  updatedAt: string;
  version: number;
  entityHref: string;
  signals: VerificationSignal[];
  evidenceChecklist: VerificationEvidenceItem[];
  maskedMetadata: {
    contactEmail: string;
    pan: string | null;
    gstin: string | null;
    cin: string | null;
  };
  history: VerificationCaseHistoryItem[];
}

export interface BookingDirectoryItem {
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  itemTitle: string;
  status: string;
  agreementStatus: string | null;
  paymentStatus: string | null;
  fundsProtectionStatus: string | null;
  quotedTotalPaise: string;
  capturedAmountPaise: string | null;
  creatorNetPaise: string;
  currency: string;
  lastActivityAt: string;
  createdAt: string;
}

export interface BookingBlockerSummary {
  code: string;
  headline: string;
  detail: string;
  owner: string;
  deliveryEligible: boolean;
  inconsistencies: string[];
}

export interface BookingDetailRecord {
  overview: {
    bookingId: string;
    brandId: string;
    brandName: string;
    creatorId: string;
    creatorName: string;
    itemTitle: string;
    itemKind: string;
    quantity: number;
    deliveryDate: string;
    brief: string;
    status: string;
    isFrozen: boolean;
    freezeReason: string | null;
    counterRound: number;
    revisionsUsed: number;
    feeConfigVersion: string;
    createdAt: string;
    updatedAt: string;
  };
  blocker: BookingBlockerSummary;
  quote: {
    basePricePaise: string;
    addonsTotalPaise: string;
    deliverableTotalPaise: string;
    brandFeePaise: string;
    taxableValuePaise: string;
    gstPaise: string;
    brandTotalPayablePaise: string;
    creatorFeePaise: string;
    creatorNetPaise: string;
    currency: string;
  };
  agreement: {
    agreementId: string;
    version: number;
    templateVersion: string;
    status: string;
    provider: string;
    brandSignedAt: string | null;
    creatorSignedAt: string | null;
    hasOriginalPdf: boolean;
    hasSignedPdf: boolean;
    pdfObjectKey: string | null;
    signedPdfObjectKey: string | null;
  } | null;
  paymentAttempts: Array<{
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
  reconciliation: Array<{
    id: string;
    status: string;
    discrepancyReason: string | null;
    checkedAt: string;
  }>;
  deliverables: Array<{
    submissionId: string;
    kind: string;
    version: number;
    status: string;
    notes: string | null;
    submittedAt: string;
  }>;
  timeline: Array<{
    id: string;
    source: 'BOOKING_EVENT' | 'ADMIN_AUDIT';
    eventType: string;
    actorId: string | null;
    actorRole: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface PaymentDirectoryItem {
  attemptId: string;
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  quotedTotalPaise: string;
  amountPaise: string;
  currency: string;
  mode: 'test' | 'live';
  status: string;
  fundsProtectionStatus: string | null;
  deliveryEligible: boolean;
  settlementStatus: string | null;
  providerOrderId: string | null;
  providerPaymentId: string | null;
  receiptNumber: string | null;
  createdAt: string;
}

export interface LedgerEntryRecord {
  entryId: string;
  bookingId: string | null;
  eventType: string;
  reason: string;
  currency: string;
  totalDebitPaise: string;
  totalCreditPaise: string;
  balanced: boolean;
  createdAt: string;
  lines: Array<{
    accountCode: string;
    ownerType: string;
    ownerId: string;
    direction: 'DEBIT' | 'CREDIT';
    amountPaise: string;
  }>;
}

export interface PaymentDetailRecord {
  payment: PaymentDirectoryItem;
  bookingStatus: string;
  blocker: BookingBlockerSummary;
  attempts: Array<{
    attemptId: string;
    status: string;
    fundsProtectionStatus: string | null;
    amountPaise: string;
    currency: string;
    providerOrderId: string | null;
    providerPaymentId: string | null;
    errorMessage: string | null;
    createdAt: string;
  }>;
  webhookEvents: Array<{
    eventId: string;
    eventType: string;
    status: string;
    receivedAt: string;
  }>;
  reconciliation: Array<{
    itemId: string;
    status: string;
    expectedState: string;
    observedState: string;
    discrepancyReason: string | null;
    checkedAt: string;
  }>;
  ledgerEntries: LedgerEntryRecord[];
  receipt: {
    receiptNumber: string | null;
    artifactAvailable: boolean;
    taxInvoiceStatus: 'NOT_CONFIGURED';
    taxInvoiceReason: string;
  };
}

export interface ReconciliationItemRecord {
  itemId: string;
  bookingId: string | null;
  attemptId: string | null;
  exceptionType: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  expectedState: string;
  observedState: string;
  discrepancyReason: string | null;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  lastCheckedAt: string;
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface ReceiptDocumentRecord {
  receiptNumber: string | null;
  attemptId: string;
  bookingId: string;
  amountPaise: string;
  currency: string;
  mode: 'test' | 'live';
  issuedAt: string;
  artifactAvailable: boolean;
  taxInvoiceStatus: 'NOT_CONFIGURED';
  taxInvoiceReason: string;
}

export interface FinanceApprovalRecord {
  requestId: string;
  actionType: 'REFUND' | 'RELEASE' | 'PAYOUT';
  bookingId: string;
  paymentId: string | null;
  amountPaise: string;
  currency: string;
  requestedByStaffId: string;
  requestedByName: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'BLOCKED';
  version: number;
  reason: string;
  maskedDestination: string | null;
  capabilityStatus: 'AVAILABLE' | 'CAPABILITY_PENDING';
  capabilityDetail: string;
  createdAt: string;
  history: Array<{
    id: string;
    decision: string;
    actorStaffId: string;
    reason: string;
    createdAt: string;
  }>;
}

export interface DisputeQueueItem {
  disputeId: string;
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  category: string;
  status: string;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  proposedOutcome: string | null;
  financeApprovalRequestId: string | null;
  lastActivityAt: string;
  createdAt: string;
}

export interface DisputeDetailRecord {
  disputeId: string;
  bookingId: string;
  brandId: string;
  brandName: string;
  creatorId: string;
  creatorName: string;
  category: string;
  reason: string;
  description: string;
  status: string;
  version: number;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  proposedOutcome: 'RESOLVED_RELEASE' | 'RESOLVED_REFUND' | 'RESOLVED_PARTIAL_REFUND' | 'DISMISSED' | null;
  proposedAmountPaise: string | null;
  proposedReason: string | null;
  proposedByStaffId: string | null;
  proposedByName: string | null;
  approvedByStaffId: string | null;
  approvedByName: string | null;
  financeApprovalRequestId: string | null;
  financeHandoffState:
    | 'NOT_REQUIRED'
    | 'DECISION_PENDING'
    | 'FINANCE_REQUEST_PENDING'
    | 'EXECUTION_BLOCKED'
    | 'PROVIDER_OUTCOME_VERIFIED';
  evidenceAssets: Array<{
    assetId: string;
    label: string;
    accessMode: 'PRIVATE_SCOPED';
  }>;
  internalNotes: Array<{
    id: string;
    actorStaffId: string;
    actorName: string;
    note: string;
    createdAt: string;
  }>;
  participantMessages: Array<{
    id: string;
    senderRole: 'BRAND' | 'CREATOR' | 'STAFF';
    body: string;
    createdAt: string;
  }>;
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string | null;
    actorName: string | null;
    fromStatus: string | null;
    toStatus: string | null;
    reason: string | null;
    createdAt: string;
  }>;
  bookingSummary: BookingDetailRecord | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupportTicketItem {
  ticketId: string;
  category: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
  status: 'OPEN' | 'IN_PROGRESS' | 'ESCALATED' | 'RESOLVED';
  subject: string;
  linkedBookingId: string | null;
  linkedBrandId: string | null;
  linkedCreatorId: string | null;
  linkedDisputeId: string | null;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  lastActivityAt: string;
  createdAt: string;
}

export interface SupportTicketDetail extends SupportTicketItem {
  internalNotes: Array<{
    id: string;
    actorStaffId: string;
    actorName: string;
    note: string;
    createdAt: string;
  }>;
  replies: Array<{
    id: string;
    clientReplyId?: string;
    actorStaffId: string;
    actorName: string;
    body: string;
    deliveryStatus:
      | 'QUEUED'
      | 'ACCEPTED_BY_PROVIDER'
      | 'DELIVERED'
      | 'FAILED'
      | 'DELIVERY_UNAVAILABLE';
    recipientMasked?: string | null;
    providerMessageId?: string | null;
    transport?: string | null;
    errorDetail?: string | null;
    createdAt: string;
  }>;
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string;
    actorName: string;
    reason: string | null;
    createdAt: string;
  }>;
}

export interface AuditLogQueryItem {
  id: string;
  seq: number | null;
  actorStaffId: string | null;
  action: string;
  targetType: string;
  targetId: string;
  outcome: 'SUCCESS' | 'DENIED' | 'FAILED';
  reason: string | null;
  correlationId: string | null;
  metadata: Record<string, unknown>;
  href: string | null;
  createdAt: string;
}

export interface SystemHealthProbe {
  key: string;
  label: string;
  status: 'HEALTHY' | 'DEGRADED' | 'UNAVAILABLE' | 'STALE' | 'UNCONFIGURED';
  detail: string;
  lastCheckedAt: string;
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

  listVerificationQueue(params: {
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
  }): Promise<{
    items: VerificationQueueItem[];
    total: number;
    page: number;
    limit: number;
    viewCounts: {
      all: number;
      assigned: number;
      unassigned: number;
      awaiting_evidence: number;
      second_review: number;
    };
  }>;

  getVerificationCaseDetail(
    caseId: string,
    actorRole: string
  ): Promise<VerificationCaseDetail | null>;

  applyVerificationCaseAction(input: {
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
  }): Promise<
    | { ok: true; detail: VerificationCaseDetail }
    | {
        ok: false;
        code:
          | 'NOT_FOUND'
          | 'FORBIDDEN'
          | 'STALE_STATE'
          | 'SECOND_REVIEW_SAME_ACTOR'
          | 'INVALID_TRANSITION'
          | 'VALIDATION_ERROR';
        detail: string;
        latest?: VerificationCaseDetail;
      }
  >;

  listBookings(params: {
    q?: string;
    status?: string;
    brandId?: string;
    creatorId?: string;
    dateFrom?: string;
    dateTo?: string;
    sort?: 'updated_desc' | 'updated_asc';
    page: number;
    limit: number;
  }): Promise<{ items: BookingDirectoryItem[]; total: number; page: number; limit: number }>;

  getBookingDetail(bookingId: string): Promise<BookingDetailRecord | null>;

  recordBookingAdminAction(input: {
    bookingId: string;
    action: 'ADD_NOTE' | 'ESCALATE_SUPPORT' | 'ESCALATE_FINANCE';
    reason: string;
    actorStaffId: string;
  }): Promise<{ ok: true } | { ok: false; code: 'NOT_FOUND' }>;

  listPayments(params: {
    q?: string;
    status?: string;
    fundsProtectionStatus?: string;
    mode?: 'test' | 'live';
    dateFrom?: string;
    dateTo?: string;
    page: number;
    limit: number;
  }): Promise<{ items: PaymentDirectoryItem[]; total: number; page: number; limit: number }>;

  getPaymentDetail(paymentId: string): Promise<PaymentDetailRecord | null>;

  listLedgerEntries(params: {
    q?: string;
    bookingId?: string;
    accountCode?: string;
    page: number;
    limit: number;
  }): Promise<{ items: LedgerEntryRecord[]; total: number; page: number; limit: number }>;

  listReconciliationItems(params: {
    status?: string;
    exceptionType?: string;
    page: number;
    limit: number;
  }): Promise<{ items: ReconciliationItemRecord[]; total: number; page: number; limit: number }>;

  applyReconciliationAction(input: {
    itemId: string;
    action: 'RECHECK' | 'ACKNOWLEDGE' | 'RESOLVE';
    reason: string;
    actorStaffId: string;
  }): Promise<{ ok: true; item: ReconciliationItemRecord } | { ok: false; code: 'NOT_FOUND' }>;

  listReceipts(params: {
    q?: string;
    mode?: 'test' | 'live';
    page: number;
    limit: number;
  }): Promise<{ items: ReceiptDocumentRecord[]; total: number; page: number; limit: number }>;

  listFinanceApprovals(params: {
    status?: string;
    actionType?: string;
    page: number;
    limit: number;
  }): Promise<{ items: FinanceApprovalRecord[]; total: number; page: number; limit: number }>;

  applyFinanceApprovalDecision(input: {
    requestId: string;
    decision: 'APPROVE' | 'REJECT';
    reason: string;
    expectedVersion: number;
    expectedAmountPaise: string;
    actorStaffId: string;
  }): Promise<
    | { ok: true; request: FinanceApprovalRecord }
    | {
        ok: false;
        code:
          | 'NOT_FOUND'
          | 'MAKER_CHECKER_VIOLATION'
          | 'STALE_STATE'
          | 'CAPABILITY_BLOCKED';
        detail: string;
        latest?: FinanceApprovalRecord;
      }
  >;

  listDisputes(params: {
    q?: string;
    status?: string;
    category?: string;
    assignee?: string;
    bookingId?: string;
    page: number;
    limit: number;
  }): Promise<{ items: DisputeQueueItem[]; total: number; page: number; limit: number }>;

  getDisputeDetail(disputeId: string): Promise<DisputeDetailRecord | null>;

  openDisputeFromBooking(input: {
    bookingId: string;
    category: string;
    reason: string;
    description: string;
    actorStaffId: string;
    actorName: string;
  }): Promise<{ ok: true; dispute: DisputeDetailRecord } | { ok: false; code: 'NOT_FOUND'; detail: string }>;

  applyDisputeAction(input: {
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
  }): Promise<
    | { ok: true; dispute: DisputeDetailRecord }
    | {
        ok: false;
        code:
          | 'NOT_FOUND'
          | 'STALE_STATE'
          | 'MAKER_CHECKER_VIOLATION'
          | 'VALIDATION_ERROR';
        detail: string;
        latest?: DisputeDetailRecord;
      }
  >;

  listSupportTickets(params: {
    actorStaffId: string;
    view?: 'all' | 'assigned' | 'unassigned';
    status?: string;
    q?: string;
    page: number;
    limit: number;
  }): Promise<{ items: SupportTicketItem[]; total: number; page: number; limit: number }>;

  getSupportTicketDetail(ticketId: string): Promise<SupportTicketDetail | null>;

  createOrGetSupportTicket(input: {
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
  }): Promise<{ ticket: SupportTicketDetail; deduplicated: boolean }>;

  applySupportTicketAction(input: {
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
  }): Promise<{ ok: true; ticket: SupportTicketDetail } | { ok: false; code: 'NOT_FOUND' | 'VALIDATION_ERROR'; detail: string }>;

  listAuditLogs(params: {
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
  }): Promise<{ items: AuditLogQueryItem[]; total: number; page: number; limit: number }>;

  getSystemHealth(): Promise<{ checkedAt: string; probes: SystemHealthProbe[] }>;
}
