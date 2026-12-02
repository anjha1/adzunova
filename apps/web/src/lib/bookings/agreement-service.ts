import crypto from 'node:crypto';
import {
  AGREEMENT_TEMPLATE_VERSION,
  activateReplacementAgreement,
  beginAgreementGeneration,
  completeSignedAgreementPdf,
  finalizeAgreementPdf,
  getActiveAgreementForBooking,
  getBookingById,
  recordVerifiedAgreementSignature,
  setAgreementEnvelopeId,
  type AgreementRecord,
  type BookingRecord,
  type BookingStatus,
  type TypedSignatureEvidence,
} from '@adzunova/payments-db';
import { AppProblemError } from '@adzunova/problem-details';
import { loadPaymentsEnv } from '../payments/env';
import { getStorageAdapterForRole } from '../storage/runtime';
import { buildPrivateKey, computeTenantShard } from '../storage/keys';
import { issueBoundedPresignedGet } from '../storage/delivery';
import type { ObjectStoragePort } from '../storage/port';
import {
  buildAgreementTermsSnapshot,
} from './agreement-pdf';
import { generatePremiumAgreementPdf } from './agreement-pdf-premium';
import { resolveBrandLogoForPdfWithReason } from './brand-logo-resolver';
import { evaluateAgreementSigningReadiness, getTemplateApprovalMetadata } from './clause-library';
import { getESignAdapter, type ESignPort } from './esign-port';

export async function generateOrGetBookingAgreement(params: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR' | 'SYSTEM';
  storageOverride?: { port: Pick<ObjectStoragePort, 'put'>; privateBucket: string };
}): Promise<{ agreement: AgreementRecord; created: boolean }> {
  const booking = await getBookingById(params.bookingId);
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} does not exist`,
    });
  }

  const env = loadPaymentsEnv();
  const issuanceMode = env.esignProvider === 'first_party' ? ('FIRST_PARTY_TYPED' as const) : undefined;
  const { logo: resolvedLogo, fallbackReason } = await resolveBrandLogoForPdfWithReason(booking.brandId);
  const initialTerms = buildAgreementTermsSnapshot(booking, 1, {
    brandLogoAssetRef: resolvedLogo?.assetRef ?? null,
    brandLogoFallbackReason: fallbackReason,
    issuanceMode,
  });

  const begun = await beginAgreementGeneration({
    bookingId: params.bookingId,
    actorId: params.actorId,
    actorRole: params.actorRole,
    templateVersion: AGREEMENT_TEMPLATE_VERSION,
    termsSnapshot: initialTerms as unknown as Record<string, unknown>,
    signWindowHours: env.agreementSignWindowHours,
  });

  if (!begun.needsPdfUpload) {
    return { agreement: begun.agreement, created: begun.created };
  }

  const terms = buildAgreementTermsSnapshot(booking, begun.agreement.version, {
    brandLogoAssetRef: resolvedLogo?.assetRef ?? null,
    brandLogoFallbackReason: fallbackReason,
    issuanceMode,
  });
  const { pdfBuffer, sha256, sizeBytes } = await generatePremiumAgreementPdf({
    agreementId: begun.agreement.agreementId,
    terms,
    generatedAtIso: begun.agreement.createdAt,
    expiresAtIso: begun.agreement.expiresAt,
    templateLegalStatus: terms.templateApproval?.legalStatus ?? 'DRAFT',
    issuanceMode: issuanceMode ?? null,
    brandSignedAt: begun.agreement.brandSignedAt,
    creatorSignedAt: begun.agreement.creatorSignedAt,
    brandLogoPng: resolvedLogo?.pngBytes ?? null,
  });

  let putPort: Pick<ObjectStoragePort, 'put'>;
  let privateBucket: string;

  if (params.storageOverride) {
    putPort = params.storageOverride.port;
    privateBucket = params.storageOverride.privateBucket;
  } else {
    const adapter = getStorageAdapterForRole('processor');
    if (!adapter.ok) {
      throw new AppProblemError({
        status: 503,
        code: 'STORAGE_NOT_CONFIGURED',
        title: 'Storage Not Configured',
        detail: adapter.reason,
      });
    }
    putPort = adapter.port;
    privateBucket = adapter.runtime.buckets.private;
  }

  const objectKey = buildPrivateKey({
    domain: 'agreements',
    tenantShard: computeTenantShard(booking.brandId),
    entityId: booking.bookingId,
    assetId: begun.agreement.agreementId,
    version: begun.agreement.version,
    ext: 'pdf',
  });

  try {
    await putPort.put(privateBucket, objectKey, pdfBuffer, {
      contentType: 'application/pdf',
      contentLength: pdfBuffer.length,
      cacheControl: 'private, no-store',
    });
  } catch (err: unknown) {
    throw new AppProblemError({
      status: 503,
      code: 'AGREEMENT_STORAGE_FAILED',
      title: 'Agreement PDF Upload Failed',
      detail:
        err instanceof Error
          ? `Could not store agreement PDF (${err.message}). Retry is safe.`
          : 'Could not store agreement PDF. Retry is safe.',
    });
  }

  const finalized = await finalizeAgreementPdf({
    agreementId: begun.agreement.agreementId,
    bookingId: params.bookingId,
    pdfBucket: privateBucket,
    pdfObjectKey: objectKey,
    pdfSha256: sha256,
    pdfSizeBytes: sizeBytes,
    provider: 'UNPINNED',
    actorId: params.actorId,
    actorRole: params.actorRole,
  });

  return { agreement: finalized, created: begun.created };
}

export async function issueReplacementBookingAgreement(params: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR' | 'SYSTEM';
  reason?: string;
  storageOverride?: { port: Pick<ObjectStoragePort, 'put'>; privateBucket: string };
}): Promise<AgreementRecord> {
  const booking = await getBookingById(params.bookingId);
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} does not exist`,
    });
  }

  if (booking.status === 'SIGNED') {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_ALREADY_SIGNED',
      title: 'Agreement Already Signed',
      detail: 'Cannot replace an already signed agreement.',
    });
  }
  if (booking.status !== 'AGREEMENT_PENDING' && booking.status !== 'ACCEPTED') {
    throw new AppProblemError({
      status: 409,
      code: 'ILLEGAL_BOOKING_TRANSITION',
      title: 'Illegal State',
      detail: `Cannot reissue agreement when booking is ${booking.status}`,
    });
  }

  const env = loadPaymentsEnv();
  const existing = await getActiveAgreementForBooking(params.bookingId);
  const nextVer = existing ? existing.version + 1 : 1;
  const issuanceMode = env.esignProvider === 'first_party' ? ('FIRST_PARTY_TYPED' as const) : undefined;
  const { logo: resolvedLogo, fallbackReason } = await resolveBrandLogoForPdfWithReason(booking.brandId);
  const terms = buildAgreementTermsSnapshot(booking, nextVer, {
    brandLogoAssetRef: resolvedLogo?.assetRef ?? null,
    brandLogoFallbackReason: fallbackReason,
    issuanceMode,
  });

  const agreementId = `agr_${crypto.randomUUID()}`;
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + env.agreementSignWindowHours * 60 * 60 * 1000);

  const { pdfBuffer, sha256, sizeBytes } = await generatePremiumAgreementPdf({
    agreementId,
    terms,
    generatedAtIso: createdAt.toISOString(),
    expiresAtIso: expiresAt.toISOString(),
    templateLegalStatus: terms.templateApproval?.legalStatus ?? 'DRAFT',
    issuanceMode: issuanceMode ?? null,
    brandSignedAt: null,
    creatorSignedAt: null,
    brandLogoPng: resolvedLogo?.pngBytes ?? null,
  });

  let putPort: Pick<ObjectStoragePort, 'put'>;
  let privateBucket: string;

  if (params.storageOverride) {
    putPort = params.storageOverride.port;
    privateBucket = params.storageOverride.privateBucket;
  } else {
    const adapter = getStorageAdapterForRole('processor');
    if (!adapter.ok) {
      throw new AppProblemError({
        status: 503,
        code: 'STORAGE_NOT_CONFIGURED',
        title: 'Storage Not Configured',
        detail: adapter.reason,
      });
    }
    putPort = adapter.port;
    privateBucket = adapter.runtime.buckets.private;
  }

  const objectKey = buildPrivateKey({
    domain: 'agreements',
    tenantShard: computeTenantShard(booking.brandId),
    entityId: booking.bookingId,
    assetId: agreementId,
    version: nextVer,
    ext: 'pdf',
  });

  try {
    await putPort.put(privateBucket, objectKey, pdfBuffer, {
      contentType: 'application/pdf',
      contentLength: pdfBuffer.length,
      cacheControl: 'private, no-store',
    });
  } catch (err: unknown) {
    throw new AppProblemError({
      status: 503,
      code: 'AGREEMENT_STORAGE_FAILED',
      title: 'Agreement PDF Upload Failed',
      detail:
        err instanceof Error
          ? `Could not store replacement agreement PDF (${err.message}). Current revision remains active.`
          : 'Could not store replacement agreement PDF. Current revision remains active.',
    });
  }

  const activated = await activateReplacementAgreement({
    agreementId,
    bookingId: params.bookingId,
    version: nextVer,
    actorId: params.actorId,
    actorRole: params.actorRole,
    templateVersion: AGREEMENT_TEMPLATE_VERSION,
    termsSnapshot: terms as unknown as Record<string, unknown>,
    pdfBucket: privateBucket,
    pdfObjectKey: objectKey,
    pdfSha256: sha256,
    pdfSizeBytes: sizeBytes,
    createdAt,
    expiresAt,
    expectedPrevAgreementId: existing?.agreementId ?? null,
    targetIssuanceMode: issuanceMode ?? null,
    reason: params.reason,
  });

  return activated.agreement;
}

export async function issueAuthorizedAgreementPdfUrl(params: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
  signed?: boolean;
  readerOverride?: Pick<ObjectStoragePort, 'presignGet'>;
}): Promise<{
  downloadUrl: string;
  expiresInSeconds: number;
  version: number;
  sha256: string;
}> {
  const booking = await getBookingById(params.bookingId);
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} does not exist`,
    });
  }

  if (
    (params.actorRole === 'BRAND' && booking.brandId !== params.actorId) ||
    (params.actorRole === 'CREATOR' && booking.creatorId !== params.actorId)
  ) {
    throw new AppProblemError({
      status: 403,
      code: 'BOOKING_FORBIDDEN',
      title: 'Forbidden',
      detail: 'You are not authorized to access this booking agreement.',
    });
  }

  const agr = await getActiveAgreementForBooking(params.bookingId);
  if (!agr || !agr.pdfObjectKey || !agr.pdfBucket || !agr.pdfSha256) {
    throw new AppProblemError({
      status: 404,
      code: 'AGREEMENT_PDF_NOT_READY',
      title: 'Agreement PDF Not Ready',
      detail: 'Agreement PDF has not been generated yet.',
    });
  }

  const useSigned = Boolean(params.signed && agr.signedPdfObjectKey && agr.signedPdfBucket);
  const bucket = useSigned ? agr.signedPdfBucket! : agr.pdfBucket;
  const objectKey = useSigned ? agr.signedPdfObjectKey! : agr.pdfObjectKey;
  const sha256 = useSigned ? agr.signedPdfSha256! : agr.pdfSha256;

  let presignPort: Pick<ObjectStoragePort, 'presignGet'>;
  if (params.readerOverride) {
    presignPort = params.readerOverride;
  } else {
    const adapter = getStorageAdapterForRole('reader');
    if (!adapter.ok) {
      throw new AppProblemError({
        status: 503,
        code: 'STORAGE_NOT_CONFIGURED',
        title: 'Storage Not Configured',
        detail: adapter.reason,
      });
    }
    presignPort = adapter.port;
  }

  const ttl = 300;
  const downloadUrl = await issueBoundedPresignedGet(presignPort, bucket, objectKey, ttl);

  return {
    downloadUrl,
    expiresInSeconds: ttl,
    version: agr.version,
    sha256,
  };
}

export async function initiateAgreementSigning(params: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
  esignOverride?: ESignPort;
}): Promise<{
  provider: string;
  envelopeId: string;
  signingUrl: string | null;
}> {
  const booking = await getBookingById(params.bookingId);
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} does not exist`,
    });
  }

  if (
    (params.actorRole === 'BRAND' && booking.brandId !== params.actorId) ||
    (params.actorRole === 'CREATOR' && booking.creatorId !== params.actorId)
  ) {
    throw new AppProblemError({
      status: 403,
      code: 'BOOKING_FORBIDDEN',
      title: 'Forbidden',
      detail: 'You are not authorized to sign this booking agreement.',
    });
  }

  const agr = await getActiveAgreementForBooking(params.bookingId);
  if (
    booking.status !== 'AGREEMENT_PENDING' ||
    !agr ||
    agr.status !== 'PENDING_SIGNATURES' ||
    !agr.pdfSha256 ||
    !agr.pdfObjectKey ||
    !agr.pdfBucket
  ) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_NOT_SIGNABLE',
      title: 'Agreement Not Ready For Signing',
      detail: 'Agreement PDF is not ready or booking is not in PENDING_SIGNATURES state.',
    });
  }

  if (new Date() > new Date(agr.expiresAt)) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_EXPIRED',
      title: 'Signing Deadline Expired',
      detail: 'Agreement signing deadline has passed. Late signatures are not permitted.',
    });
  }

  if (!booking.brandName?.trim() || !booking.creatorName?.trim()) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_SIGNER_DETAILS_INCOMPLETE',
      title: 'Signer Details Incomplete',
      detail: 'Both Brand and Creator signer names must be present before starting e-sign.',
    });
  }

  const alreadySignedByRole =
    params.actorRole === 'BRAND' ? Boolean(agr.brandSignedAt) : Boolean(agr.creatorSignedAt);
  if (alreadySignedByRole) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_ALREADY_SIGNED_BY_ROLE',
      title: 'Already Signed',
      detail: `Your role (${params.actorRole}) has already signed this agreement version.`,
    });
  }

  // Server-side provider mode, pinned-method, and legal/template approval gate
  const env = loadPaymentsEnv();
  if (env.esignProvider === 'off') {
    throw new AppProblemError({
      status: 503,
      code: 'ESIGN_NOT_CONFIGURED',
      title: 'E-Sign Disabled',
      detail: env.esignDiagnosticReason || 'E-sign provider is disabled (ESIGN_PROVIDER=off).',
    });
  }
  if (env.esignProvider === 'first_party') {
    throw new AppProblemError({
      status: 409,
      code: 'ESIGN_PROVIDER_MISMATCH',
      title: 'First-Party E-Sign Active',
      detail: 'ESIGN_PROVIDER=first_party is active. Use the in-app typed acceptance flow instead of external e-sign.',
    });
  }

  const esign = params.esignOverride ?? getESignAdapter();
  if (!esign.isConfigured()) {
    throw new AppProblemError({
      status: 503,
      code: 'ESIGN_NOT_CONFIGURED',
      title: 'E-Sign Not Configured',
      detail: env.esignDiagnosticReason || `External e-sign provider "${env.esignProvider}" is not configured.`,
    });
  }

  const hasSigningActivity = Boolean(agr.brandSignedAt || agr.creatorSignedAt || agr.providerEnvelopeId);
  if (
    hasSigningActivity &&
    agr.provider &&
    agr.provider !== 'UNPINNED' &&
    agr.provider !== 'UNCONFIGURED' &&
    agr.provider !== esign.providerName
  ) {
    throw new AppProblemError({
      status: 409,
      code: 'ESIGN_PROVIDER_MISMATCH',
      title: 'Signing Method Already Pinned',
      detail: `Agreement version ${agr.version} is pinned to ${agr.provider} and cannot use ${esign.providerName}.`,
    });
  }

  const snap = agr.termsSnapshot as Partial<import('./agreement-pdf').AgreementTermsSnapshot> & {
    clauses?: readonly { status: string }[];
    decisions?: readonly { id: string; status: string }[];
  };
  const templateApproval = snap.templateApproval ?? getTemplateApprovalMetadata(agr.templateVersion);
  const readiness = evaluateAgreementSigningReadiness({
    templateApproval,
    missingRequiredFields: Array.isArray(snap.missingRequiredFields) ? snap.missingRequiredFields : [],
    esignConfigured: env.esignConfigured || esign.isConfigured(),
    ...(Array.isArray(snap.clauses) ? { clauses: snap.clauses } : {}),
    ...(Array.isArray(snap.decisions) ? { decisions: snap.decisions } : {}),
  });
  if (!readiness.allowed) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_DRAFT_SIGNING_BLOCKED',
      title: 'Agreement Signing Blocked',
      detail: readiness.reasons[0] || 'Agreement is not approved for signing.',
    });
  }

  const rolePath = params.actorRole === 'BRAND' ? 'brand' : 'creator';
  const returnUrl = `${env.appBaseUrl}/${rolePath}/offers?bookingId=${encodeURIComponent(booking.bookingId)}&esign=returned`;
  const webhookUrl = `${env.appBaseUrl}/api/bookings/agreements/webhook`;

  const session = await esign.createSigningSession({
    agreementId: agr.agreementId,
    bookingId: booking.bookingId,
    version: agr.version,
    pdfSha256: agr.pdfSha256,
    signerRole: params.actorRole,
    signerId: params.actorId,
    signerName: params.actorRole === 'BRAND' ? booking.brandName : booking.creatorName,
    expiresAt: agr.expiresAt,
    existingEnvelopeId: agr.providerEnvelopeId ?? null,
    returnUrl,
    webhookUrl,
  });

  if (session.envelopeId && session.envelopeId !== agr.providerEnvelopeId) {
    await setAgreementEnvelopeId({
      agreementId: agr.agreementId,
      provider: session.provider,
      providerEnvelopeId: session.envelopeId,
    });
  }

  return {
    provider: session.provider,
    envelopeId: session.envelopeId,
    signingUrl: session.signingUrl,
  };
}

export const FIRST_PARTY_CONSENT_VERSION = 'consent_v1_2026_12';
export const FIRST_PARTY_CONSENT_TEXT =
  'I have reviewed this agreement. I agree to its terms and intend my typed name to record my acceptance of this version.';

function resolveStoragePutPort(
  storageOverride?: { port: Pick<ObjectStoragePort, 'put'>; privateBucket: string }
): { putPort: Pick<ObjectStoragePort, 'put'>; privateBucket: string } {
  if (storageOverride) {
    return { putPort: storageOverride.port, privateBucket: storageOverride.privateBucket };
  }
  const adapter = getStorageAdapterForRole('processor');
  if (!adapter.ok) {
    throw new AppProblemError({
      status: 503,
      code: 'STORAGE_NOT_CONFIGURED',
      title: 'Storage Not Configured',
      detail: adapter.reason,
    });
  }
  return { putPort: adapter.port, privateBucket: adapter.runtime.buckets.private };
}

function extractSignatureDetails(
  signedAt: string | null,
  evidence: TypedSignatureEvidence | Record<string, unknown> | null
): { typedName: string | null; place: string | null; signedAt: string | null; method: string | null } | null {
  if (!signedAt) return null;
  return {
    typedName: typeof evidence?.typedName === 'string' ? evidence.typedName : null,
    place: typeof evidence?.place === 'string' ? evidence.place : null,
    signedAt,
    method: typeof evidence?.method === 'string' ? evidence.method : null,
  };
}

async function generateAndStoreFinalSignedPdf(params: {
  booking: BookingRecord;
  agreement: AgreementRecord;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
  storageOverride?: { port: Pick<ObjectStoragePort, 'put'>; privateBucket: string };
}): Promise<{ agreement: AgreementRecord; bookingStatus: BookingStatus }> {
  const { booking, agreement, actorId, actorRole, storageOverride } = params;
  const { logo: resolvedLogo, fallbackReason } = await resolveBrandLogoForPdfWithReason(booking.brandId);
  const existingTerms = agreement.termsSnapshot as Partial<import('./agreement-pdf').AgreementTermsSnapshot>;
  const freshTerms = buildAgreementTermsSnapshot(booking, agreement.version, {
    brandLogoAssetRef: resolvedLogo?.assetRef ?? null,
    brandLogoFallbackReason: fallbackReason,
  });
  const terms: import('./agreement-pdf').AgreementTermsSnapshot = {
    ...freshTerms,
    ...existingTerms,
    agreementVersion: agreement.version,
    templateVersion: agreement.templateVersion,
  };

  const effectiveIssuanceMode =
    existingTerms.issuanceMode ??
    (agreement.provider === 'ADZUNOVA_FIRST_PARTY' ? 'FIRST_PARTY_TYPED' : null);

  const { pdfBuffer, sha256 } = await generatePremiumAgreementPdf({
    agreementId: agreement.agreementId,
    terms,
    generatedAtIso: agreement.createdAt,
    expiresAtIso: agreement.expiresAt,
    templateLegalStatus: terms.templateApproval?.legalStatus ?? 'DRAFT',
    issuanceMode: effectiveIssuanceMode,
    brandSignedAt: agreement.brandSignedAt,
    creatorSignedAt: agreement.creatorSignedAt,
    brandSignatureDetails: extractSignatureDetails(agreement.brandSignedAt, agreement.brandSignatureEvidence),
    creatorSignatureDetails: extractSignatureDetails(
      agreement.creatorSignedAt,
      agreement.creatorSignatureEvidence
    ),
    brandLogoPng: resolvedLogo?.pngBytes ?? null,
  });

  const { putPort, privateBucket } = resolveStoragePutPort(storageOverride);
  const signedObjectKey = buildPrivateKey({
    domain: 'agreements',
    tenantShard: computeTenantShard(booking.brandId),
    entityId: booking.bookingId,
    assetId: `${agreement.agreementId}-signed`,
    version: agreement.version,
    ext: 'pdf',
  });

  try {
    await putPort.put(privateBucket, signedObjectKey, pdfBuffer, {
      contentType: 'application/pdf',
      contentLength: pdfBuffer.length,
      cacheControl: 'private, no-store',
    });
  } catch (err: unknown) {
    throw new AppProblemError({
      status: 503,
      code: 'SIGNED_AGREEMENT_PDF_STORAGE_FAILED',
      title: 'Signed Agreement PDF Storage Failed',
      detail:
        err instanceof Error
          ? `Both signatures are recorded, but storing the final signed PDF failed (${err.message}). Retry safely without signing again.`
          : 'Both signatures are recorded, but storing the final signed PDF failed. Retry safely without signing again.',
    });
  }

  const completed = await completeSignedAgreementPdf({
    agreementId: agreement.agreementId,
    bookingId: booking.bookingId,
    version: agreement.version,
    pdfSha256: agreement.pdfSha256!,
    signedPdf: {
      bucket: privateBucket,
      objectKey: signedObjectKey,
      sha256,
    },
    actorId,
    actorRole,
  });

  return {
    agreement: completed.agreement,
    bookingStatus: completed.bookingStatus,
  };
}

export async function submitFirstPartyAgreementSignature(params: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
  agreementId: string;
  version: number;
  pdfSha256: string;
  agreed: boolean;
  consentVersion: string;
  fullLegalName: string;
  place: string;
  storageOverride?: { port: Pick<ObjectStoragePort, 'put'>; privateBucket: string };
}): Promise<{
  agreement: AgreementRecord;
  bookingStatus: BookingStatus;
  duplicate: boolean;
  waitingForOtherSigner: boolean;
}> {
  if (!params.agreed) {
    throw new AppProblemError({
      status: 400,
      code: 'AGREEMENT_CONSENT_REQUIRED',
      title: 'Consent Required',
      detail: 'You must agree to the terms before signing.',
    });
  }

  if (params.consentVersion !== FIRST_PARTY_CONSENT_VERSION) {
    throw new AppProblemError({
      status: 400,
      code: 'AGREEMENT_CONSENT_VERSION_MISMATCH',
      title: 'Invalid Consent Version',
      detail: 'Consent version does not match the current agreement consent text.',
    });
  }

  const typedName = params.fullLegalName.trim();
  const place = params.place.trim();
  if (typedName.length < 2 || typedName.length > 120) {
    throw new AppProblemError({
      status: 400,
      code: 'AGREEMENT_SIGNER_NAME_INVALID',
      title: 'Invalid Full Legal Name',
      detail: 'Please enter your full legal name (2 to 120 characters).',
    });
  }
  if (place.length < 2 || place.length > 120) {
    throw new AppProblemError({
      status: 400,
      code: 'AGREEMENT_SIGNER_PLACE_INVALID',
      title: 'Invalid Place',
      detail: 'Please enter your city and state (2 to 120 characters).',
    });
  }

  const booking = await getBookingById(params.bookingId);
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} does not exist`,
    });
  }

  if (
    (params.actorRole === 'BRAND' && booking.brandId !== params.actorId) ||
    (params.actorRole === 'CREATOR' && booking.creatorId !== params.actorId)
  ) {
    throw new AppProblemError({
      status: 403,
      code: 'BOOKING_FORBIDDEN',
      title: 'Forbidden',
      detail: 'You are not authorized to sign this booking agreement.',
    });
  }

  const agr = await getActiveAgreementForBooking(params.bookingId);
  if (!agr) {
    throw new AppProblemError({
      status: 404,
      code: 'AGREEMENT_NOT_FOUND',
      title: 'Agreement Not Found',
      detail: `No active agreement found for booking ${params.bookingId}`,
    });
  }

  if (
    agr.agreementId !== params.agreementId ||
    agr.version !== params.version ||
    agr.pdfSha256 !== params.pdfSha256
  ) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_VERSION_MISMATCH',
      title: 'Agreement Version or Hash Mismatch',
      detail: 'This agreement version has been superseded or does not match the active PDF.',
    });
  }

  if (!agr.pdfObjectKey || !agr.pdfBucket || !agr.pdfSha256) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_NOT_SIGNABLE',
      title: 'Agreement Not Ready For Signing',
      detail: 'Agreement PDF is not ready.',
    });
  }

  if (agr.status === 'EXPIRED' || booking.status === 'EXPIRED' || new Date() > new Date(agr.expiresAt)) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_EXPIRED',
      title: 'Signing Deadline Expired',
      detail: 'Agreement signing deadline has passed. Late signatures are not permitted.',
    });
  }

  const env = loadPaymentsEnv();
  if (env.esignProvider === 'off') {
    throw new AppProblemError({
      status: 503,
      code: 'ESIGN_NOT_CONFIGURED',
      title: 'E-Sign Disabled',
      detail: env.esignDiagnosticReason || 'E-sign provider is disabled (ESIGN_PROVIDER=off).',
    });
  }
  if (env.esignProvider !== 'first_party') {
    throw new AppProblemError({
      status: 409,
      code: 'ESIGN_PROVIDER_MISMATCH',
      title: 'First-Party E-Sign Not Active',
      detail: `ESIGN_PROVIDER=${env.esignProvider} is configured; first-party typed acceptance is not active.`,
    });
  }

  const hasSigningActivity = Boolean(agr.brandSignedAt || agr.creatorSignedAt || agr.providerEnvelopeId);
  if (
    hasSigningActivity &&
    agr.provider &&
    agr.provider !== 'UNPINNED' &&
    agr.provider !== 'UNCONFIGURED' &&
    agr.provider !== 'ADZUNOVA_FIRST_PARTY'
  ) {
    throw new AppProblemError({
      status: 409,
      code: 'ESIGN_PROVIDER_MISMATCH',
      title: 'Signing Method Already Pinned',
      detail: `Agreement version ${agr.version} is pinned to ${agr.provider} and cannot accept first-party typed signatures.`,
    });
  }

  const snap = agr.termsSnapshot as Partial<import('./agreement-pdf').AgreementTermsSnapshot> & {
    clauses?: readonly { status: string }[];
    decisions?: readonly { id: string; status: string }[];
  };
  const templateApproval = snap.templateApproval ?? getTemplateApprovalMetadata(agr.templateVersion);
  const readiness = evaluateAgreementSigningReadiness({
    templateApproval,
    missingRequiredFields: Array.isArray(snap.missingRequiredFields) ? snap.missingRequiredFields : [],
    esignConfigured: env.esignConfigured,
    esignProvider: env.esignProvider,
    issuanceMode: snap.issuanceMode ?? null,
    isAgreementActive: agr.status === 'PENDING_SIGNATURES',
    isExpired: new Date() > new Date(agr.expiresAt),
    hasImmutablePdf: Boolean(agr.pdfObjectKey && agr.pdfBucket && agr.pdfSha256),
    pinnedProvider:
      hasSigningActivity &&
      agr.provider &&
      agr.provider !== 'UNPINNED' &&
      agr.provider !== 'UNCONFIGURED'
        ? agr.provider
        : null,
    ...(Array.isArray(snap.clauses) ? { clauses: snap.clauses } : {}),
    ...(Array.isArray(snap.decisions) ? { decisions: snap.decisions } : {}),
  });
  if (!readiness.allowed) {
    throw new AppProblemError({
      status: 409,
      code: readiness.isLegacyDraft ? 'AGREEMENT_LEGACY_DRAFT_REISSUE_REQUIRED' : 'AGREEMENT_DRAFT_SIGNING_BLOCKED',
      title: readiness.isLegacyDraft ? 'Agreement Revision Needs Reissue' : 'Agreement Signing Blocked',
      detail: readiness.primaryReason || 'Agreement is not ready for first-party signing.',
    });
  }

  // If already SIGNED, return idempotently
  if (agr.status === 'SIGNED') {
    return {
      agreement: agr,
      bookingStatus: booking.status,
      duplicate: true,
      waitingForOtherSigner: false,
    };
  }

  if (booking.status !== 'AGREEMENT_PENDING' || agr.status !== 'PENDING_SIGNATURES') {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_NOT_SIGNABLE',
      title: 'Agreement Not Ready For Signing',
      detail: `Agreement is in status ${agr.status}.`,
    });
  }

  // Recovery path: both already signed, final signed PDF upload previously failed
  if (agr.brandSignedAt && agr.creatorSignedAt && !agr.signedPdfObjectKey) {
    const completed = await generateAndStoreFinalSignedPdf({
      booking,
      agreement: agr,
      actorId: params.actorId,
      actorRole: params.actorRole,
      storageOverride: params.storageOverride,
    });
    return {
      agreement: completed.agreement,
      bookingStatus: completed.bookingStatus,
      duplicate: true,
      waitingForOtherSigner: false,
    };
  }

  const serverTimestamp = new Date().toISOString();
  const evidence: TypedSignatureEvidence = {
    method: 'FIRST_PARTY_TYPED_ACCEPTANCE',
    typedName,
    place,
    signerRole: params.actorRole,
    signerId: params.actorId,
    consentVersion: FIRST_PARTY_CONSENT_VERSION,
    consentText: FIRST_PARTY_CONSENT_TEXT,
    agreedAt: serverTimestamp,
    agreementId: agr.agreementId,
    version: agr.version,
    pdfSha256: agr.pdfSha256,
  };

  const callbackId = `firstparty:${agr.agreementId}:v${agr.version}:${params.actorRole}:${params.actorId}`;

  const runRecordSignature = () =>
    recordVerifiedAgreementSignature({
      agreementId: agr.agreementId,
      bookingId: booking.bookingId,
      version: agr.version,
      pdfSha256: agr.pdfSha256!,
      signerRole: params.actorRole,
      signerId: params.actorId,
      callbackId,
      provider: 'ADZUNOVA_FIRST_PARTY',
      evidence: evidence as unknown as Record<string, unknown>,
      signedPdf: null,
      requireSignedPdfOnCompletion: true,
    });

  let recorded: Awaited<ReturnType<typeof recordVerifiedAgreementSignature>>;
  try {
    recorded = await runRecordSignature();
  } catch (err: unknown) {
    const isTransient =
      err instanceof Error &&
      (err.message.includes('WriteConflict') ||
        err.message.includes('TransientTransactionError') ||
        (err as { code?: string }).code === 'AGREEMENT_CONCURRENCY_CONFLICT');
    if (!isTransient) throw err;
    recorded = await runRecordSignature();
  }

  const latestAgr = recorded.agreement;
  if (latestAgr.brandSignedAt && latestAgr.creatorSignedAt && latestAgr.status === 'PENDING_SIGNATURES') {
    const completed = await generateAndStoreFinalSignedPdf({
      booking,
      agreement: latestAgr,
      actorId: params.actorId,
      actorRole: params.actorRole,
      storageOverride: params.storageOverride,
    });
    return {
      agreement: completed.agreement,
      bookingStatus: completed.bookingStatus,
      duplicate: recorded.duplicate,
      waitingForOtherSigner: false,
    };
  }

  const waitingForOtherSigner =
    latestAgr.status === 'PENDING_SIGNATURES' &&
    Boolean(params.actorRole === 'BRAND' ? latestAgr.brandSignedAt && !latestAgr.creatorSignedAt : latestAgr.creatorSignedAt && !latestAgr.brandSignedAt);

  return {
    agreement: latestAgr,
    bookingStatus: recorded.bookingStatus,
    duplicate: recorded.duplicate,
    waitingForOtherSigner,
  };
}

export async function retryFinalSignedAgreementPdf(params: {
  bookingId: string;
  actorId: string;
  actorRole: 'BRAND' | 'CREATOR';
  storageOverride?: { port: Pick<ObjectStoragePort, 'put'>; privateBucket: string };
}): Promise<{
  agreement: AgreementRecord;
  bookingStatus: BookingStatus;
  alreadyCompleted: boolean;
}> {
  const booking = await getBookingById(params.bookingId);
  if (!booking) {
    throw new AppProblemError({
      status: 404,
      code: 'BOOKING_NOT_FOUND',
      title: 'Booking Not Found',
      detail: `Booking ${params.bookingId} does not exist`,
    });
  }

  if (
    (params.actorRole === 'BRAND' && booking.brandId !== params.actorId) ||
    (params.actorRole === 'CREATOR' && booking.creatorId !== params.actorId)
  ) {
    throw new AppProblemError({
      status: 403,
      code: 'BOOKING_FORBIDDEN',
      title: 'Forbidden',
      detail: 'You are not authorized to finalize this booking agreement.',
    });
  }

  const agr = await getActiveAgreementForBooking(params.bookingId);
  if (!agr) {
    throw new AppProblemError({
      status: 404,
      code: 'AGREEMENT_NOT_FOUND',
      title: 'Agreement Not Found',
      detail: `No active agreement found for booking ${params.bookingId}`,
    });
  }

  if (agr.status === 'SIGNED' && agr.signedPdfObjectKey) {
    return {
      agreement: agr,
      bookingStatus: booking.status,
      alreadyCompleted: true,
    };
  }

  if (agr.status !== 'PENDING_SIGNATURES' || !agr.brandSignedAt || !agr.creatorSignedAt) {
    throw new AppProblemError({
      status: 409,
      code: 'AGREEMENT_NOT_READY_FOR_FINAL_PDF',
      title: 'Both Signatures Required',
      detail: 'Both Brand and Creator must sign before finalizing the signed PDF.',
    });
  }

  const completed = await generateAndStoreFinalSignedPdf({
    booking,
    agreement: agr,
    actorId: params.actorId,
    actorRole: params.actorRole,
    storageOverride: params.storageOverride,
  });

  return {
    agreement: completed.agreement,
    bookingStatus: completed.bookingStatus,
    alreadyCompleted: false,
  };
}
