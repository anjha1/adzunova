import { hasPermission } from '../auth/rbac';
import type { DisputeDetailRecord } from './ops-store';

export function deriveFinanceHandoffState(input: {
  status: string;
  proposedOutcome: string | null;
  financeApprovalStatus?: string | null;
  capabilityStatus?: string | null;
  providerVerified?: boolean;
}): DisputeDetailRecord['financeHandoffState'] {
  if (input.status === 'DISMISSED') return 'NOT_REQUIRED';
  if (
    !['RESOLVED_REFUND', 'RESOLVED_PARTIAL_REFUND', 'RESOLVED_RELEASE'].includes(input.status)
  ) {
    return 'DECISION_PENDING';
  }
  if (input.providerVerified) return 'PROVIDER_OUTCOME_VERIFIED';
  if (input.capabilityStatus && input.capabilityStatus !== 'AVAILABLE') {
    return 'EXECUTION_BLOCKED';
  }
  if (input.financeApprovalStatus === 'APPROVED') return 'PROVIDER_OUTCOME_VERIFIED';
  return 'FINANCE_REQUEST_PENDING';
}

export function resolveAuditTargetHref(
  role: string,
  targetType: string,
  targetId: string
): string | null {
  if (!targetId) return null;
  if (targetType === 'brand_profile' && hasPermission(role, 'brands:read')) {
    return `/brands/${encodeURIComponent(targetId)}`;
  }
  if (targetType === 'creator_profile' && hasPermission(role, 'creators:read')) {
    return `/creators/${encodeURIComponent(targetId)}`;
  }
  if (targetType === 'pay_booking' && hasPermission(role, 'bookings:read')) {
    return `/marketplace/bookings/${encodeURIComponent(targetId)}`;
  }
  if (targetType === 'pay_dispute' && hasPermission(role, 'disputes:read')) {
    return `/trust/disputes/${encodeURIComponent(targetId)}`;
  }
  if (targetType === 'support_ticket' && hasPermission(role, 'support:read')) {
    return `/support/tickets/${encodeURIComponent(targetId)}`;
  }
  if (targetType === 'staff_account' && hasPermission(role, 'staff:read')) {
    return `/staff/${encodeURIComponent(targetId)}`;
  }
  if (targetType === 'finance_approval_request' && hasPermission(role, 'finance:read')) {
    return '/finance/approvals';
  }
  return null;
}

const REDACTED_KEYS = new Set([
  'token',
  'secret',
  'password',
  'passwordHash',
  'sessionToken',
  'signedUrl',
  'presignedUrl',
  'otpCode',
  'pan',
  'gstin',
  'cin',
]);

export function redactAuditMetadata(
  raw: Record<string, unknown> | undefined | null
): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (REDACTED_KEYS.has(k) || /secret|token|password|key|signedurl/i.test(k)) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = v;
    }
  }
  return out;
}
