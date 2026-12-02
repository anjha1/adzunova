import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { toProblemDetails } from '@adzunova/problem-details';
import {
  AGREEMENT_TEMPLATE_VERSION,
  getActiveAgreementForBooking,
  getBookingById,
  listAgreementsForBooking,
} from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';
import {
  evaluateAgreementSigningReadiness,
  getTemplateApprovalMetadata,
} from '@/lib/bookings/clause-library';
import {
  FIRST_PARTY_CONSENT_TEXT,
  FIRST_PARTY_CONSENT_VERSION,
  generateOrGetBookingAgreement,
  issueReplacementBookingAgreement,
} from '@/lib/bookings/agreement-service';
import type { AuthSession } from '@/lib/auth';

function resolveTemplateReadiness(agreement: Awaited<ReturnType<typeof getActiveAgreementForBooking>>) {
  if (!agreement) {
    const meta = getTemplateApprovalMetadata(AGREEMENT_TEMPLATE_VERSION);
    return {
      templateLegalStatus: meta.legalStatus,
      templateApprovalReasons: [] as string[],
    };
  }
  const snap = agreement.termsSnapshot as {
    templateApproval?: ReturnType<typeof getTemplateApprovalMetadata>;
    missingRequiredFields?: string[];
    clauses?: readonly { status: string }[];
    decisions?: readonly { id: string; status: string }[];
  };
  const meta = snap.templateApproval ?? getTemplateApprovalMetadata(agreement.templateVersion);
  const env = loadPaymentsEnv();
  const readiness = evaluateAgreementSigningReadiness({
    templateApproval: meta,
    missingRequiredFields: Array.isArray(snap.missingRequiredFields) ? snap.missingRequiredFields : [],
    esignConfigured: env.esignConfigured,
    ...(Array.isArray(snap.clauses) ? { clauses: snap.clauses } : {}),
    ...(Array.isArray(snap.decisions) ? { decisions: snap.decisions } : {}),
  });
  return {
    templateLegalStatus: meta.legalStatus,
    templateApprovalReasons: readiness.reasons,
  };
}

function resolveAgreementSigningCapabilities(
  agreement: Awaited<ReturnType<typeof getActiveAgreementForBooking>>
) {
  const env = loadPaymentsEnv();
  const hasSigningActivity = Boolean(
    agreement && (agreement.brandSignedAt || agreement.creatorSignedAt || agreement.providerEnvelopeId)
  );
  const pinnedProvider =
    hasSigningActivity &&
    agreement?.provider &&
    agreement.provider !== 'UNPINNED' &&
    agreement.provider !== 'UNCONFIGURED'
      ? agreement.provider
      : null;

  const expectedProviderName =
    env.esignProvider === 'first_party'
      ? 'ADZUNOVA_FIRST_PARTY'
      : env.esignProvider === 'off'
        ? null
        : env.esignProvider.toUpperCase();

  const providerMismatch = Boolean(
    pinnedProvider && expectedProviderName && pinnedProvider !== expectedProviderName
  );
  const firstPartySigningEnabled =
    env.esignProvider === 'first_party' && (!pinnedProvider || pinnedProvider === 'ADZUNOVA_FIRST_PARTY');
  const esignConfigured = env.esignConfigured && !providerMismatch;

  let esignMessage: string | null = null;
  if (providerMismatch) {
    esignMessage = `This agreement version is pinned to ${pinnedProvider} and cannot switch to ${env.esignProvider}.`;
  } else if (!env.esignConfigured) {
    esignMessage = env.esignDiagnosticReason || 'E-sign is currently unavailable.';
  }

  return {
    pinnedProvider,
    firstPartySigningEnabled,
    esignConfigured,
    esignProvider: env.esignProvider,
    esignMessage,
  };
}

function resolveSignerDefaults(
  session: AuthSession,
  booking: NonNullable<Awaited<ReturnType<typeof getBookingById>>>
) {
  if (session.user.role === 'BRAND') {
    const authorizedSignatory =
      session.profile?.contactName?.trim() ||
      session.user.displayName?.trim() ||
      session.profile?.billingContact?.name?.trim() ||
      '';
    const city = session.profile?.legalAddress?.city?.trim() || '';
    const state = session.profile?.legalAddress?.state?.trim() || '';
    const suggestedPlace = [city, state].filter(Boolean).join(', ');
    return {
      authorizedSignatory: authorizedSignatory || null,
      suggestedSignerName: authorizedSignatory,
      suggestedPlace,
    };
  }
  const creatorDisplay =
    session.profile?.displayName?.trim() ||
    session.user.displayName?.trim() ||
    booking.creatorName?.trim() ||
    '';
  return {
    authorizedSignatory: null,
    suggestedSignerName: creatorDisplay,
    suggestedPlace: '',
  };
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const booking = await getBookingById(id);
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }
    if (
      (session.user.role === 'BRAND' && booking.brandId !== session.user.id) ||
      (session.user.role === 'CREATOR' && booking.creatorId !== session.user.id)
    ) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const agreement = await getActiveAgreementForBooking(id);
    const allVersions = await listAgreementsForBooking(id);
    const { templateLegalStatus, templateApprovalReasons } = resolveTemplateReadiness(agreement);
    const signingCaps = resolveAgreementSigningCapabilities(agreement);
    const signerDefaults = resolveSignerDefaults(session, booking);
    return NextResponse.json({
      agreement,
      versions: allVersions.map((v) => ({
        version: v.version,
        templateVersion: v.templateVersion,
        status: v.status,
        createdAt: v.createdAt,
        pdfSha256: v.pdfSha256,
      })),
      templateLegalStatus,
      templateApprovalReasons,
      consentVersion: FIRST_PARTY_CONSENT_VERSION,
      consentText: FIRST_PARTY_CONSENT_TEXT,
      ...signerDefaults,
      ...signingCaps,
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const result = await generateOrGetBookingAgreement({
      bookingId: id,
      actorId: session.user.id,
      actorRole: session.user.role,
    });
    const booking = await getBookingById(id);
    const { templateLegalStatus, templateApprovalReasons } = resolveTemplateReadiness(result.agreement);
    const signingCaps = resolveAgreementSigningCapabilities(result.agreement);
    const signerDefaults = booking ? resolveSignerDefaults(session, booking) : {};
    return NextResponse.json(
      {
        agreement: result.agreement,
        booking,
        created: result.created,
        templateLegalStatus,
        templateApprovalReasons,
        consentVersion: FIRST_PARTY_CONSENT_VERSION,
        consentText: FIRST_PARTY_CONSENT_TEXT,
        ...signerDefaults,
        ...signingCaps,
      },
      { status: result.created ? 201 : 200 }
    );
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}

/**
 * PUT /api/bookings/[id]/agreement
 *
 * Supersedes any existing agreement and regenerates the PDF into the production bucket.
 * Use when the existing PDF is inaccessible (e.g. stored in a dev bucket, storage migration).
 */
export async function PUT(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session?.user || (session.user.role !== 'BRAND' && session.user.role !== 'CREATOR')) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { id } = await context.params;
    const booking = await getBookingById(id);
    if (!booking) {
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 });
    }
    if (
      (session.user.role === 'BRAND' && booking.brandId !== session.user.id) ||
      (session.user.role === 'CREATOR' && booking.creatorId !== session.user.id)
    ) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const result = await issueReplacementBookingAgreement({
      bookingId: id,
      actorId: session.user.id,
      actorRole: session.user.role,
      reason: 'PDF regenerated (storage migration)',
    });
    const env = loadPaymentsEnv();
    const { templateLegalStatus, templateApprovalReasons } = resolveTemplateReadiness(result);
    return NextResponse.json(
      {
        agreement: result,
        templateLegalStatus,
        templateApprovalReasons,
        esignConfigured: env.esignConfigured,
        esignProvider: env.esignProvider,
        esignMessage: env.esignConfigured
          ? null
          : env.esignDiagnosticReason || 'E-sign is currently unavailable.',
      },
      { status: 200 }
    );
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
