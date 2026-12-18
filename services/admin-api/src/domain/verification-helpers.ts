import type {
  VerificationEvidenceItem,
  VerificationReviewState,
  VerificationSignal,
} from './ops-store';

export interface VerificationCaseStateRecord {
  caseId: string;
  entityType: 'BRAND' | 'CREATOR';
  entityId: string;
  reviewState: VerificationReviewState;
  riskLevel: 'STANDARD' | 'HIGH';
  requiresSecondReview: boolean;
  firstReviewerStaffId: string | null;
  assignedToStaffId: string | null;
  assignedToName: string | null;
  version: number;
  updatedAt: Date;
  history: Array<{
    id: string;
    action: string;
    actorStaffId: string | null;
    actorName: string | null;
    fromState: VerificationReviewState | null;
    toState: VerificationReviewState | null;
    reason: string | null;
    note: string | null;
    createdAt: string;
  }>;
}

const PAN_REGEX = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const CIN_REGEX = /^[LU][0-9]{5}[A-Z]{2}[0-9]{4}[A-Z]{3}[0-9]{6}$/;

export function deriveInitialBrandReviewState(verificationStatus?: string | null): VerificationReviewState {
  if (verificationStatus === 'VERIFIED') return 'APPROVED';
  if (verificationStatus === 'RESTRICTED' || verificationStatus === 'SUSPENDED') return 'REJECTED';
  return 'PENDING';
}

export function deriveInitialCreatorReviewState(profileStatus?: string | null): VerificationReviewState {
  if (profileStatus === 'VERIFIED') return 'APPROVED';
  if (profileStatus === 'CHANGES_REQUESTED') return 'AWAITING_EVIDENCE';
  return 'PENDING';
}

export function deriveNextActionLabel(state: VerificationReviewState, assignedToStaffId: string | null): string {
  switch (state) {
    case 'PENDING':
      return assignedToStaffId ? 'Review signals & decide' : 'Claim or assign case';
    case 'IN_REVIEW':
      return 'Verify evidence & decide';
    case 'AWAITING_EVIDENCE':
      return 'Awaiting applicant evidence';
    case 'NEEDS_SECOND_REVIEW':
      return 'Second reviewer sign-off required';
    case 'APPROVED':
      return 'Verified';
    case 'REJECTED':
      return 'Rejected / Restricted';
  }
}

export function buildBrandVerificationSignals(input: {
  emailVerified: boolean;
  domainVerified?: boolean;
  website?: string | null;
  pan?: string | null;
  gstin?: string | null;
  cin?: string | null;
  verificationStatus?: string | null;
  businessVerification?: boolean;
  maskedEmail: string;
  maskedPan: string | null;
  maskedGstin: string | null;
  maskedCin: string | null;
}): {
  signals: VerificationSignal[];
  evidenceChecklist: VerificationEvidenceItem[];
} {
  const panValid = input.pan ? PAN_REGEX.test(input.pan.trim().toUpperCase()) : false;
  const gstinValid = input.gstin ? GSTIN_REGEX.test(input.gstin.trim().toUpperCase()) : false;
  const cinValid = input.cin ? CIN_REGEX.test(input.cin.trim().toUpperCase()) : false;

  const signals: VerificationSignal[] = [
    {
      key: 'company_email',
      label: 'Company Email Verification',
      status: input.emailVerified ? 'PASS' : 'PENDING',
      detail: input.emailVerified ? `Verified (${input.maskedEmail})` : `Unverified (${input.maskedEmail})`,
    },
    {
      key: 'domain_proof',
      label: 'Domain Ownership',
      status: input.domainVerified ? 'PASS' : input.website ? 'PENDING' : 'MISSING',
      detail: input.domainVerified
        ? `Verified (${input.website || 'domain'})`
        : input.website
        ? `Website provided (${input.website}), domain proof pending`
        : 'No website provided',
    },
    {
      key: 'tax_identifier',
      label: 'Tax Identifier Validation (PAN / GSTIN)',
      status: panValid || gstinValid ? 'PASS' : input.pan || input.gstin ? 'FAIL' : 'MISSING',
      detail: [
        input.pan ? `PAN: ${input.maskedPan} (${panValid ? 'format valid' : 'invalid format'})` : 'PAN: missing',
        input.gstin ? `GSTIN: ${input.maskedGstin} (${gstinValid ? 'format valid' : 'invalid format'})` : 'GSTIN: optional/missing',
      ].join(' · '),
    },
    {
      key: 'registry_verification',
      label: 'Registry / Business Verification (CIN)',
      status:
        input.businessVerification || input.verificationStatus === 'VERIFIED'
          ? 'PASS'
          : input.cin
          ? cinValid
            ? 'PENDING'
            : 'FAIL'
          : 'MISSING',
      detail: input.cin
        ? `CIN: ${input.maskedCin} (${cinValid ? 'format valid' : 'invalid format'})`
        : 'CIN not submitted',
    },
  ];

  const evidenceChecklist: VerificationEvidenceItem[] = [
    {
      key: 'contactEmail',
      label: 'Corporate Contact Email',
      status: input.emailVerified ? 'VERIFIED' : 'PENDING',
      detail: input.maskedEmail,
      revealField: 'contactEmail',
    },
    {
      key: 'pan',
      label: 'Company PAN',
      status: input.pan ? (panValid ? 'VERIFIED' : 'PENDING') : 'MISSING',
      detail: input.maskedPan ?? 'Not submitted',
      revealField: input.pan ? 'pan' : undefined,
    },
    {
      key: 'gstin',
      label: 'GSTIN Certificate / Number',
      status: input.gstin ? (gstinValid ? 'VERIFIED' : 'PENDING') : 'MISSING',
      detail: input.maskedGstin ?? 'Not submitted',
      revealField: input.gstin ? 'gstin' : undefined,
    },
    {
      key: 'cin',
      label: 'MCA CIN Registration',
      status: input.cin ? (cinValid ? 'VERIFIED' : 'PENDING') : 'MISSING',
      detail: input.maskedCin ?? 'Not submitted',
      revealField: input.cin ? 'cin' : undefined,
    },
  ];

  return { signals, evidenceChecklist };
}

export function buildCreatorVerificationSignals(input: {
  emailVerified: boolean;
  onboardingCompleted: boolean;
  profileStatus: string;
  socialCount: number;
  kycStatus?: string | null;
  maskedEmail: string;
}): {
  signals: VerificationSignal[];
  evidenceChecklist: VerificationEvidenceItem[];
} {
  const signals: VerificationSignal[] = [
    {
      key: 'creator_email',
      label: 'Account Email Verification',
      status: input.emailVerified ? 'PASS' : 'PENDING',
      detail: input.emailVerified ? `Verified (${input.maskedEmail})` : `Unverified (${input.maskedEmail})`,
    },
    {
      key: 'profile_completeness',
      label: 'Onboarding & Storefront Profile',
      status: input.onboardingCompleted ? 'PASS' : 'PENDING',
      detail: `Profile status: ${input.profileStatus}`,
    },
    {
      key: 'social_connections',
      label: 'Social Account Connections',
      status: input.socialCount > 0 ? 'PASS' : 'MISSING',
      detail: `${input.socialCount} connected social account(s)`,
    },
    {
      key: 'creator_kyc',
      label: 'Payout KYC Status',
      status: input.kycStatus === 'VERIFIED' ? 'PASS' : input.kycStatus ? 'PENDING' : 'MISSING',
      detail: input.kycStatus ? `KYC: ${input.kycStatus}` : 'No KYC submission yet',
    },
  ];

  const evidenceChecklist: VerificationEvidenceItem[] = [
    {
      key: 'email',
      label: 'Verified Account Email',
      status: input.emailVerified ? 'VERIFIED' : 'PENDING',
      detail: input.maskedEmail,
    },
    {
      key: 'social',
      label: 'Connected Social Channel',
      status: input.socialCount > 0 ? 'VERIFIED' : 'MISSING',
      detail: `${input.socialCount} channel(s) linked`,
    },
    {
      key: 'kyc',
      label: 'Creator Payout KYC',
      status: input.kycStatus === 'VERIFIED' ? 'VERIFIED' : input.kycStatus ? 'PENDING' : 'MISSING',
      detail: input.kycStatus ?? 'Not started',
    },
  ];

  return { signals, evidenceChecklist };
}

export function computeVerificationTransition(input: {
  current: VerificationCaseStateRecord;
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
  assignToStaffId?: string;
  assignToName?: string | null;
  reason?: string;
  note?: string;
  now: Date;
}):
  | { ok: true; next: VerificationCaseStateRecord; domainStatusSync?: 'VERIFIED' | 'REJECTED' | 'CHANGES_REQUESTED' }
  | {
      ok: false;
      code:
        | 'SECOND_REVIEW_SAME_ACTOR'
        | 'INVALID_TRANSITION'
        | 'VALIDATION_ERROR';
      detail: string;
    } {
  const { current, action, actorStaffId, actorName, now } = input;
  const trimmedReason = input.reason?.trim() || '';
  const trimmedNote = input.note?.trim() || '';

  if (
    (action === 'REQUEST_EVIDENCE' || action === 'REJECT' || action === 'ESCALATE') &&
    trimmedReason.length < 5
  ) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      detail: `Action ${action} requires a reason of at least 5 characters.`,
    };
  }

  if (action === 'ADD_NOTE' && trimmedNote.length < 3 && trimmedReason.length < 3) {
    return {
      ok: false,
      code: 'VALIDATION_ERROR',
      detail: 'Note text is required.',
    };
  }

  let nextState: VerificationReviewState = current.reviewState;
  let assignedToStaffId = current.assignedToStaffId;
  let assignedToName = current.assignedToName;
  let firstReviewerStaffId = current.firstReviewerStaffId;
  let requiresSecondReview = current.requiresSecondReview;
  let riskLevel = current.riskLevel;
  let domainStatusSync: 'VERIFIED' | 'REJECTED' | 'CHANGES_REQUESTED' | undefined;

  if (action === 'CLAIM') {
    assignedToStaffId = actorStaffId;
    assignedToName = actorName;
    if (current.reviewState === 'PENDING') {
      nextState = 'IN_REVIEW';
    }
  } else if (action === 'ASSIGN') {
    if (!input.assignToStaffId?.trim()) {
      return {
        ok: false,
        code: 'VALIDATION_ERROR',
        detail: 'assignToStaffId is required for ASSIGN.',
      };
    }
    assignedToStaffId = input.assignToStaffId.trim();
    assignedToName = input.assignToName ?? input.assignToStaffId.trim();
    if (current.reviewState === 'PENDING') {
      nextState = 'IN_REVIEW';
    }
  } else if (action === 'REQUEST_EVIDENCE') {
    nextState = 'AWAITING_EVIDENCE';
    domainStatusSync = 'CHANGES_REQUESTED';
  } else if (action === 'ESCALATE') {
    nextState = 'NEEDS_SECOND_REVIEW';
    requiresSecondReview = true;
    riskLevel = 'HIGH';
    if (!firstReviewerStaffId) {
      firstReviewerStaffId = actorStaffId;
    }
  } else if (action === 'REJECT') {
    nextState = 'REJECTED';
    domainStatusSync = 'REJECTED';
  } else if (action === 'APPROVE') {
    if (current.reviewState === 'NEEDS_SECOND_REVIEW') {
      if (current.firstReviewerStaffId && current.firstReviewerStaffId === actorStaffId) {
        return {
          ok: false,
          code: 'SECOND_REVIEW_SAME_ACTOR',
          detail: 'Second review must be completed by a different authorized reviewer.',
        };
      }
      nextState = 'APPROVED';
      domainStatusSync = 'VERIFIED';
    } else if (requiresSecondReview && !current.firstReviewerStaffId) {
      firstReviewerStaffId = actorStaffId;
      nextState = 'NEEDS_SECOND_REVIEW';
    } else if (requiresSecondReview && current.firstReviewerStaffId === actorStaffId) {
      return {
        ok: false,
        code: 'SECOND_REVIEW_SAME_ACTOR',
        detail: 'High-risk case requires a second distinct reviewer to approve.',
      };
    } else {
      nextState = 'APPROVED';
      domainStatusSync = 'VERIFIED';
    }
  }

  const historyEntry = {
    id: `vh_${now.getTime()}_${Math.random().toString(36).slice(2, 8)}`,
    action,
    actorStaffId,
    actorName,
    fromState: current.reviewState,
    toState: nextState,
    reason: trimmedReason || null,
    note: trimmedNote || null,
    createdAt: now.toISOString(),
  };

  return {
    ok: true,
    domainStatusSync,
    next: {
      ...current,
      reviewState: nextState,
      riskLevel,
      requiresSecondReview,
      firstReviewerStaffId,
      assignedToStaffId,
      assignedToName,
      version: current.version + 1,
      updatedAt: now,
      history: [historyEntry, ...current.history].slice(0, 50),
    },
  };
}
