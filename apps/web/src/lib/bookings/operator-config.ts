/**
 * operator-config.ts
 *
 * Server-side Platform Operator & Udyam Registration configuration (A-01).
 * Explicitly allowlists only fields safe for authorized agreement rendering.
 * Never exposes secrets, family identifiers, gender, or social category.
 */

export interface OperatorSnapshot {
  legalName: string | null;
  entityType: string | null;
  registeredAddress: string | null;
  gstin: string | null;
  cin: string | null;
  udyamEnterpriseName: string;
  udyamRegistrationNumber: string;
  udyamClassificationLabel: string;
  udyamMajorActivityLabel: string;
  udyamVerificationUrl: string | null;
  roleStatus: 'PENDING_COUNSEL_APPROVAL' | 'APPROVED';
  approvedRoleText: string | null;
}

const DEFAULT_UDYAM_URL =
  'https://udyamregistration.gov.in/verifyudyambarcode.aspx?verifyudrn=/17yAxuHGxn8GmueaoZ6ykEfUBu8qSB+M/bJRdkB0tk=';

/**
 * Validate Udyam verification URL against expected HTTPS host & path.
 * Preserves the exact supplied string (including literal `+` and trailing `=`).
 */
export function validateUdyamVerificationUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname.toLowerCase() !== 'udyamregistration.gov.in') return null;
    if (parsed.pathname !== '/verifyudyambarcode.aspx') return null;
    if (!parsed.search.includes('verifyudrn=')) return null;
    // Return the exact original trimmed string so `+` and `=` are preserved verbatim
    return trimmed;
  } catch {
    return null;
  }
}

function formatClassification(raw: string | undefined): string {
  const v = (raw || 'MICRO').trim().toUpperCase();
  if (v === 'MICRO') return 'Micro Enterprise';
  if (v === 'SMALL') return 'Small Enterprise';
  if (v === 'MEDIUM') return 'Medium Enterprise';
  return raw?.trim() || 'Micro Enterprise';
}

function formatMajorActivity(raw: string | undefined): string {
  const v = (raw || 'SERVICES').trim().toUpperCase();
  if (v === 'SERVICES') return 'Services';
  if (v === 'MANUFACTURING') return 'Manufacturing';
  if (v === 'TRADING') return 'Trading';
  return raw?.trim() || 'Services';
}

function cleanOptional(val: string | undefined): string | null {
  const t = (val || '').trim();
  return t.length > 0 ? t : null;
}

/**
 * Resolve & allowlist server-side Platform Operator configuration.
 */
export function loadOperatorSnapshot(
  env: Record<string, string | undefined> = process.env
): OperatorSnapshot {
  const rawUrl = env.ADZUNOVA_UDYAM_VERIFICATION_URL ?? DEFAULT_UDYAM_URL;
  return {
    legalName: cleanOptional(env.ADZUNOVA_LEGAL_NAME),
    entityType: cleanOptional(env.ADZUNOVA_ENTITY_TYPE),
    registeredAddress: cleanOptional(env.ADZUNOVA_REGISTERED_ADDRESS),
    gstin: cleanOptional(env.ADZUNOVA_GSTIN),
    cin: cleanOptional(env.ADZUNOVA_CIN),
    udyamEnterpriseName: (env.ADZUNOVA_UDYAM_ENTERPRISE_NAME || 'ADZUNOVA').trim(),
    udyamRegistrationNumber: (env.ADZUNOVA_UDYAM_REGISTRATION_NUMBER || 'UDYAM-BR-10-0083873').trim(),
    udyamClassificationLabel: formatClassification(env.ADZUNOVA_UDYAM_ENTERPRISE_CLASSIFICATION),
    udyamMajorActivityLabel: formatMajorActivity(env.ADZUNOVA_UDYAM_MAJOR_ACTIVITY),
    udyamVerificationUrl: validateUdyamVerificationUrl(rawUrl),
    roleStatus: 'PENDING_COUNSEL_APPROVAL',
    approvedRoleText: null,
  };
}
