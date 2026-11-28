import type { AuthSession, BrandProfileData } from '@/lib/auth-types';
import { isBookingFeatureEnabled } from '@adzunova/payments-db';

/** Inline helper: returns true when the email domain matches the brand's registered website hostname. */
function isSameCompanyDomain(
  email: string | null | undefined,
  website: string | null | undefined
): { matches: boolean } {
  if (!email || !website) return { matches: false };
  const emailDomain = email.split('@')[1]?.toLowerCase().trim();
  if (!emailDomain) return { matches: false };
  let host: string;
  try {
    const withScheme = /^https?:\/\//i.test(website) ? website : `https://${website}`;
    host = new URL(withScheme).hostname.toLowerCase().replace(/^www\./, '').replace(/\.+$/, '');
  } catch {
    return { matches: false };
  }
  return { matches: emailDomain === host };
}

export type BrandEligibilityCode =
  | 'ELIGIBLE'
  | 'BRAND_SIGN_IN_REQUIRED'
  | 'FEATURE_BOOKINGS_DISABLED'
  | 'BRAND_ACCOUNT_RESTRICTED'
  | 'BRAND_EMAIL_VERIFICATION_REQUIRED';

export interface BrandBookingEligibilityResult {
  eligible: boolean;
  code: BrandEligibilityCode;
  title: string;
  reason: string;
  verificationMethod: 'COMPANY_EMAIL_OTP' | 'STATUTORY_KYC' | 'NONE';
  nextActionHref?: string;
  nextActionLabel?: string;
}

export async function evaluateBrandBookingEligibility(
  session: AuthSession | null
): Promise<BrandBookingEligibilityResult> {
  if (!session?.user || session.user.role !== 'BRAND') {
    return {
      eligible: false,
      code: 'BRAND_SIGN_IN_REQUIRED',
      title: 'Brand Sign-In Required',
      reason: 'Sign in as a Brand to request collaboration.',
      verificationMethod: 'NONE',
    };
  }

  const enabled = await isBookingFeatureEnabled();
  if (!enabled) {
    return {
      eligible: false,
      code: 'FEATURE_BOOKINGS_DISABLED',
      title: 'Bookings Disabled',
      reason: 'Collaboration booking requests are not enabled yet.',
      verificationMethod: 'NONE',
    };
  }

  const brandProfile = session.profile as BrandProfileData | undefined;
  if (
    brandProfile?.verificationStatus === 'SUSPENDED' ||
    brandProfile?.verificationStatus === 'RESTRICTED'
  ) {
    return {
      eligible: false,
      code: 'BRAND_ACCOUNT_RESTRICTED',
      title: 'Account Restricted',
      reason: 'Your brand account is currently restricted or suspended. Contact support.',
      verificationMethod: 'NONE',
    };
  }

  const isLegacyOrKycVerified = brandProfile?.verificationStatus === 'VERIFIED';
  const domainCheck = isSameCompanyDomain(session.user.email, brandProfile?.website);
  const isCompanyEmailVerified =
    Boolean(brandProfile?.companyEmailVerified) &&
    Boolean(session.user.emailVerified) &&
    domainCheck.matches;

  if (isCompanyEmailVerified) {
    return {
      eligible: true,
      code: 'ELIGIBLE',
      title: 'Verified Brand',
      reason: 'Verified via company email.',
      verificationMethod: 'COMPANY_EMAIL_OTP',
    };
  }

  if (isLegacyOrKycVerified) {
    return {
      eligible: true,
      code: 'ELIGIBLE',
      title: 'Verified Business',
      reason: 'Verified business account.',
      verificationMethod: 'STATUTORY_KYC',
    };
  }

  return {
    eligible: false,
    code: 'BRAND_EMAIL_VERIFICATION_REQUIRED',
    title: 'Business Verification Required',
    reason:
      'Verify your registered same-domain company email in Brand Onboarding before sending collaboration requests.',
    verificationMethod: 'NONE',
    nextActionHref: '/brand/onboarding',
    nextActionLabel: 'Complete Verification',
  };
}
