/**
 * clause-library.ts
 *
 * Versioned Clause Library (C-01..C-25), Platform Document Registry (G-01..G-05),
 * Release Decisions (Q-01..Q-04), and Server-Side Signing Gate.
 *
 * Never invents legal clauses, arbitration seats, kill fees, or tax rules.
 * Until counsel/CA approves and sets templateLegalStatus = 'APPROVED',
 * signing remains strictly blocked server-side.
 */

export type ApprovalStatus = 'PENDING_LEGAL_APPROVAL' | 'PENDING_CA_APPROVAL' | 'APPROVED';

export interface ClauseDefinition {
  id: string;
  title: string;
  version: string;
  status: ApprovalStatus;
  lawReference: string | null;
  approvedText: string | null;
}

export const CLAUSE_LIBRARY_VERSION = 'cl_v1_2026_11';

export const CLAUSE_DEFINITIONS: readonly ClauseDefinition[] = [
  { id: 'C-01', title: 'Definitions, Term & Effective Date', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-02', title: 'Scope of Work & Deliverable Specifications', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-03', title: 'Review, Approval & Revisions', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-04', title: 'Minimum Live Period & Deletion', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-05', title: 'Late Delivery & Non-Delivery Remedies', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-06', title: 'IP Ownership, Licence, Territory & Exclusivity', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'Copyright Act, 1957, s.19', approvedText: null },
  { id: 'C-07', title: 'Creator Warranties (Originality & Account Ownership)', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-08', title: 'Brand Warranties (Claims & Logo Rights)', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-09', title: 'Likeness, Voice & AI Replication Restrictions', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-10', title: 'Moral Rights & Credit', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-11', title: 'Content Standards & Regulated Categories', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-12', title: 'Advertising Disclosure Obligations (#ad / #sponsored)', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'CCPA Guidelines 2022; ASCI Guidelines', approvedText: null },
  { id: 'C-13', title: 'Confidentiality & Survival', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-14', title: 'Privacy & Data Protection', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'DPDP Act, 2023', approvedText: null },
  { id: 'C-15', title: 'Indemnity & Limitation of Liability', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-16', title: 'Platform Operator Role & Limited Liability', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-17', title: 'Independent Contractor Relationship', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-18', title: 'Termination, Cancellation & Kill Fee', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'Indian Contract Act, 1872, s.74', approvedText: null },
  { id: 'C-19', title: 'Force Majeure & Platform Disruption', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-20', title: 'Non-Circumvention Scope & Duration', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'Indian Contract Act, 1872, s.27', approvedText: null },
  { id: 'C-21', title: 'Dispute Escalation, Governing Law & Arbitration', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'Arbitration and Conciliation Act, 1996', approvedText: null },
  { id: 'C-22', title: 'Entire Agreement, Precedence, Notices & Electronic Execution', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'Information Technology Act, 2000', approvedText: null },
  { id: 'C-23', title: 'Incorporation of Platform Policies', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-24', title: 'KYC/AML Holds, Dispute Freeze & Chargebacks', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: null, approvedText: null },
  { id: 'C-25', title: 'Grievance Officer Contact', version: 'v1', status: 'PENDING_LEGAL_APPROVAL', lawReference: 'Consumer Protection (E-Commerce) Rules, 2020', approvedText: null },
];

export interface PlatformPolicyRef {
  key: 'TOS' | 'PRIVACY' | 'PAYMENT_REFUND' | 'DISPUTE' | 'GRIEVANCE';
  id: string;
  title: string;
  version: string;
  path: string | null; // null if not yet live/published
  status: 'LIVE_UNAPPROVED_FOR_AGREEMENT' | 'PENDING_PUBLICATION' | 'APPROVED';
}

export const PLATFORM_POLICY_REGISTRY: readonly PlatformPolicyRef[] = [
  { key: 'TOS', id: 'G-01', title: 'Terms of Service', version: 'v1', path: '/terms', status: 'LIVE_UNAPPROVED_FOR_AGREEMENT' },
  { key: 'PRIVACY', id: 'G-02', title: 'Privacy Policy', version: 'v1', path: '/privacy', status: 'LIVE_UNAPPROVED_FOR_AGREEMENT' },
  { key: 'PAYMENT_REFUND', id: 'G-03', title: 'Payment, Refund & Cancellation Policy', version: 'pending', path: null, status: 'PENDING_PUBLICATION' },
  { key: 'DISPUTE', id: 'G-04', title: 'Dispute Resolution Policy', version: 'pending', path: null, status: 'PENDING_PUBLICATION' },
  { key: 'GRIEVANCE', id: 'G-05', title: 'Grievance Officer Details', version: 'pending', path: null, status: 'PENDING_PUBLICATION' },
];

export interface ReleaseDecisionRecord {
  id: 'Q-01' | 'Q-02' | 'Q-03' | 'Q-04';
  topic: string;
  owner: string;
  status: 'OPEN' | 'DECIDED';
  summary: string | null;
}

export const RELEASE_DECISIONS: readonly ReleaseDecisionRecord[] = [
  { id: 'Q-01', topic: 'E-Sign method, stamp state, method & value', owner: 'Lawyer', status: 'OPEN', summary: null },
  { id: 'Q-02', topic: 'Operator classification & GST/TDS/TCS treatment', owner: 'Lawyer + CA', status: 'OPEN', summary: null },
  { id: 'Q-03', topic: 'Gateway custody/hold/release compliance with RBI rules', owner: 'Lawyer', status: 'OPEN', summary: null },
  { id: 'Q-04', topic: 'Non-circumvention, kill-fee & auto-approve enforceability', owner: 'Lawyer', status: 'OPEN', summary: null },
];

export interface TemplateApprovalMetadata {
  templateVersion: string;
  clauseLibraryVersion: string;
  legalStatus: 'DRAFT' | 'LEGAL_REVIEW' | 'APPROVED';
  approvalRef: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}

export function getTemplateApprovalMetadata(templateVersion: string): TemplateApprovalMetadata {
  // Template remains DRAFT until counsel/CA sign-off is recorded in an approved registry
  return {
    templateVersion,
    clauseLibraryVersion: CLAUSE_LIBRARY_VERSION,
    legalStatus: 'DRAFT',
    approvalRef: null,
    approvedBy: null,
    approvedAt: null,
  };
}

export interface SigningReadinessCheck {
  allowed: boolean;
  reasons: string[];
  primaryReason: string | null;
  isLegacyDraft: boolean;
  needsReissue: boolean;
}

export function evaluateAgreementSigningReadiness(params: {
  templateApproval: TemplateApprovalMetadata;
  missingRequiredFields: string[];
  esignConfigured: boolean;
  esignProvider?: 'off' | 'first_party' | 'leegality' | 'digio' | 'docusign';
  issuanceMode?: 'FIRST_PARTY_TYPED' | 'EXTERNAL_PROVIDER' | null;
  isAgreementActive?: boolean;
  isExpired?: boolean;
  hasImmutablePdf?: boolean;
  pinnedProvider?: string | null;
  clauses?: readonly { status: string }[];
  decisions?: readonly { id: string; status: string }[];
}): SigningReadinessCheck {
  const reasons: string[] = [];
  let isLegacyDraft = false;
  let needsReissue = false;

  if (params.esignProvider === 'off') {
    reasons.push('E-sign provider is disabled (ESIGN_PROVIDER=off).');
    return {
      allowed: false,
      reasons,
      primaryReason: reasons[0] ?? null,
      isLegacyDraft: false,
      needsReissue: false,
    };
  }

  if (params.esignProvider === 'first_party') {
    if (params.pinnedProvider && params.pinnedProvider !== 'ADZUNOVA_FIRST_PARTY') {
      reasons.push(
        `This agreement version is pinned to ${params.pinnedProvider} and cannot use first_party.`
      );
    }
    if (params.isAgreementActive === false) {
      reasons.push('Agreement is not in PENDING_SIGNATURES state.');
    }
    if (params.issuanceMode !== 'FIRST_PARTY_TYPED') {
      isLegacyDraft = true;
      needsReissue = true;
      reasons.push(
        'This revision was issued as a draft. Reissue a new first-party revision to enable typed electronic acceptance.'
      );
    }
    if (params.hasImmutablePdf === false) {
      reasons.push('Agreement PDF is not stored or missing SHA-256.');
    }
    if (params.isExpired === true) {
      reasons.push('Agreement signing deadline has passed.');
    }

    return {
      allowed: reasons.length === 0,
      reasons,
      primaryReason: reasons[0] ?? null,
      isLegacyDraft,
      needsReissue,
    };
  }

  if (params.pinnedProvider && params.esignProvider) {
    const expected = params.esignProvider.toUpperCase();
    if (params.pinnedProvider !== expected) {
      reasons.push(
        `This agreement version is pinned to ${params.pinnedProvider} and cannot switch to ${params.esignProvider}.`
      );
    }
  }

  if (params.templateApproval.legalStatus !== 'APPROVED' || !params.templateApproval.approvalRef) {
    reasons.push('Template is in DRAFT status pending legal counsel & CA approval (A-01–A-08).');
  }

  const unapprovedClauses = (params.clauses ?? CLAUSE_DEFINITIONS).filter((c) => c.status !== 'APPROVED');
  if (unapprovedClauses.length > 0) {
    reasons.push(`${unapprovedClauses.length} operative clauses (C-01–C-25) are pending legal approval.`);
  }

  const openDecisions = (params.decisions ?? RELEASE_DECISIONS).filter((q) => q.status !== 'DECIDED');
  if (openDecisions.length > 0) {
    reasons.push(`Open legal/CA decisions (${openDecisions.map((d) => d.id).join(', ')}) must be settled.`);
  }

  if (params.missingRequiredFields.length > 0) {
    reasons.push(`Missing required party/agreement details: ${params.missingRequiredFields.join(', ')}.`);
  }

  if (!params.esignConfigured) {
    reasons.push('E-sign provider is not configured.');
  }

  if (params.isExpired === true) {
    reasons.push('Agreement signing deadline has passed.');
  }

  return {
    allowed: reasons.length === 0,
    reasons,
    primaryReason: reasons[0] ?? null,
    isLegacyDraft,
    needsReissue,
  };
}
