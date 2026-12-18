import type { BookingBlockerSummary } from './ops-store';

export function parseQuotePaise(quote: Record<string, unknown> | undefined | null) {
  const q = quote ?? {};
  const str = (k: string, fallback = '0') =>
    q[k] !== undefined && q[k] !== null ? String(q[k]) : fallback;

  return {
    basePricePaise: str('basePricePaise'),
    addonsTotalPaise: str('addonsTotalPaise'),
    deliverableTotalPaise: str('deliverableTotalPaise'),
    brandFeePaise: str('brandFeePaise'),
    taxableValuePaise: str('taxableValuePaise'),
    gstPaise: str('gstPaise'),
    brandTotalPayablePaise: str('brandTotalPayablePaise', str('totalPayablePaise')),
    creatorFeePaise: str('creatorFeePaise'),
    creatorNetPaise: str('creatorNetPaise', str('creatorNetBeforeTdsPaise')),
    currency: typeof q.currency === 'string' ? q.currency : 'INR',
  };
}

export function deriveBookingBlockerSummary(input: {
  bookingStatus: string;
  isFrozen?: boolean;
  freezeReason?: string | null;
  agreement: {
    status: string;
    brandSignedAt: string | null;
    creatorSignedAt: string | null;
    pdfObjectKey: string | null;
    signedPdfObjectKey: string | null;
  } | null;
  latestAttempt: {
    attemptId: string;
    status: string;
    fundsProtectionStatus?: string | null;
    errorMessage?: string | null;
  } | null;
  latestDeliverable: {
    submissionId: string;
    kind: string;
    status: string;
  } | null;
  latestReconciliation: {
    status: string;
    discrepancyReason?: string | null;
  } | null;
}): BookingBlockerSummary {
  const inconsistencies: string[] = [];

  if (input.isFrozen) {
    return {
      code: 'DISPUTE_FREEZE',
      headline: 'Booking frozen due to active dispute',
      detail: input.freezeReason || 'Manual or dispute freeze is active; payouts and transitions are paused.',
      owner: 'Trust & Support / Dispute Admin',
      deliveryEligible: false,
      inconsistencies,
    };
  }

  if (!input.agreement && ['AGREEMENT_PENDING', 'PAYMENT_PENDING', 'FUNDS_SECURED', 'IN_PROGRESS', 'COMPLETED'].includes(input.bookingStatus)) {
    inconsistencies.push('Active agreement record is missing for this booking.');
  }

  if (input.agreement) {
    if (!input.agreement.pdfObjectKey && input.agreement.status !== 'DRAFT') {
      inconsistencies.push('Original agreement PDF object key is missing.');
    }
    if (input.agreement.status === 'SIGNED' && !input.agreement.signedPdfObjectKey) {
      inconsistencies.push('Agreement is SIGNED but final signed PDF artifact key is missing.');
    }
  }

  if (input.bookingStatus === 'REQUESTED' || input.bookingStatus === 'COUNTERED') {
    return {
      code: 'OFFER_NEGOTIATION',
      headline:
        input.bookingStatus === 'REQUESTED'
          ? 'Awaiting Creator response to brand offer'
          : 'Counteroffer awaiting counterparty decision',
      detail: 'Offer terms have not been mutually accepted yet.',
      owner: input.bookingStatus === 'REQUESTED' ? 'Creator' : 'Brand / Creator',
      deliveryEligible: false,
      inconsistencies,
    };
  }

  if (input.bookingStatus === 'ACCEPTED' || input.bookingStatus === 'AGREEMENT_PENDING') {
    if (!input.agreement) {
      return {
        code: 'AGREEMENT_MISSING',
        headline: 'Accepted terms awaiting agreement generation',
        detail: 'No active agreement record exists yet.',
        owner: 'Brand / Creator',
        deliveryEligible: false,
        inconsistencies,
      };
    }

    const missingSigners: string[] = [];
    if (!input.agreement.brandSignedAt) missingSigners.push('Brand');
    if (!input.agreement.creatorSignedAt) missingSigners.push('Creator');
    if (missingSigners.length > 0) {
      return {
        code: 'SIGNATURE_PENDING',
        headline: `Agreement signature pending (${missingSigners.join(' & ')})`,
        detail: `Waiting for ${missingSigners.join(' and ')} to sign agreement.`,
        owner: missingSigners.join(' & '),
        deliveryEligible: false,
        inconsistencies,
      };
    }
  }

  if (
    input.latestAttempt?.status === 'CAPTURED_NO_ROUTE' ||
    (input.latestAttempt?.status === 'CAPTURED' &&
      input.latestAttempt.fundsProtectionStatus !== 'HELD' &&
      input.bookingStatus === 'PAYMENT_PENDING')
  ) {
    return {
      code: 'CAPTURED_NO_ROUTE',
      headline: 'Payment captured · Funds protection pending',
      detail:
        'Razorpay payment was captured, but Route funds-hold confirmation is pending or unavailable. Creator work remains locked.',
      owner: 'Finance / Platform Route Configuration',
      deliveryEligible: false,
      inconsistencies,
    };
  }

  if (input.latestAttempt?.status === 'VERIFICATION_PENDING') {
    return {
      code: 'PAYMENT_VERIFICATION_PENDING',
      headline: 'Payment verification pending',
      detail: `Attempt ${input.latestAttempt.attemptId} is awaiting webhook or provider reconciliation.`,
      owner: 'Finance / System Reconciliation',
      deliveryEligible: false,
      inconsistencies,
    };
  }

  if (input.bookingStatus === 'PAYMENT_PENDING') {
    return {
      code: 'PAYMENT_PENDING',
      headline: 'Awaiting Brand payment',
      detail: input.latestAttempt
        ? `Latest attempt (${input.latestAttempt.attemptId}) status: ${input.latestAttempt.status}.`
        : 'Agreement is ready; no captured payment attempt recorded yet.',
      owner: 'Brand',
      deliveryEligible: false,
      inconsistencies,
    };
  }

  if (input.latestDeliverable && input.latestDeliverable.status === 'SUBMITTED') {
    return {
      code: 'DELIVERABLE_REVIEW_PENDING',
      headline: `Deliverable awaiting Brand review (${input.latestDeliverable.kind})`,
      detail: `Submission ${input.latestDeliverable.submissionId} is awaiting approval or revision request.`,
      owner: 'Brand',
      deliveryEligible: true,
      inconsistencies,
    };
  }

  if (['FUNDS_SECURED', 'IN_PROGRESS', 'REVISION_REQUESTED'].includes(input.bookingStatus)) {
    return {
      code: 'DELIVERY_IN_PROGRESS',
      headline: 'Funds secured · Creator delivery in progress',
      detail: 'Escrow/funds protection is confirmed; Creator is eligible to submit deliverables.',
      owner: 'Creator',
      deliveryEligible: true,
      inconsistencies,
    };
  }

  if (['COMPLETED', 'RELEASED', 'SETTLED'].includes(input.bookingStatus)) {
    return {
      code: 'COMPLETED',
      headline: `Booking ${input.bookingStatus.toLowerCase()}`,
      detail: 'Core collaboration milestones are complete.',
      owner: 'None (Completed)',
      deliveryEligible: true,
      inconsistencies,
    };
  }

  return {
    code: input.bookingStatus,
    headline: `Booking status: ${input.bookingStatus}`,
    detail:
      inconsistencies.length > 0
        ? inconsistencies.join(' ')
        : 'Inspect recorded events and payment attempts below.',
    owner: 'Operations',
    deliveryEligible: false,
    inconsistencies,
  };
}
