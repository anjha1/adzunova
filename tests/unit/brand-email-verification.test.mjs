import test from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeWebsiteHostname,
  isSameCompanyDomain,
  maskEmailAddress,
} from '../../services/identity-service/src/domain/services/company-email-domain.ts';
import { computeBrandVerificationBadge } from '../../services/identity-service/src/domain/services/business-verification-service.ts';
import { OtpService } from '../../services/identity-service/src/application/services/otp-service.ts';
import { evaluateBrandBookingEligibility } from '../../apps/web/src/lib/bookings/brand-eligibility.ts';
import { getPaymentsMongoDb, closePaymentsDb } from '../../packages/payments-db/src/index.ts';

test('Company Domain Matching: exact normalized match, lookalikes, and hosted URLs', () => {
  assert.equal(normalizeWebsiteHostname('https://www.techseva.in/about'), 'techseva.in');
  assert.equal(normalizeWebsiteHostname('HTTP://WWW.TECHSEVA.IN'), 'techseva.in');

  // Matching custom domain
  const ok = isSameCompanyDomain('owner@techseva.in', 'https://www.techseva.in');
  assert.equal(ok.matches, true);
  assert.equal(ok.emailDomain, 'techseva.in');
  assert.equal(ok.websiteHost, 'techseva.in');

  // Lookalike / suffix / subdomain rejections
  assert.equal(isSameCompanyDomain('owner@techseva.in.evil.com', 'https://www.techseva.in').matches, false);
  assert.equal(isSameCompanyDomain('owner@mytechseva.in', 'https://www.techseva.in').matches, false);
  assert.equal(isSameCompanyDomain('owner@mail.techseva.in', 'https://www.techseva.in').matches, false);

  // Hosted URL mismatch rejected (no hosted-URL exception)
  assert.equal(isSameCompanyDomain('owner@gmail.com', 'https://tech-seva.onrender.com').matches, false);
  assert.equal(isSameCompanyDomain('owner@techseva.in', 'https://tech-seva.onrender.com').matches, false);

  assert.equal(maskEmailAddress('owner@techseva.in'), 'ow***@techseva.in');
});

test('Badge Engine: DNS verified alone does not grant Verified Brand; companyEmailVerified does', () => {
  const dnsOnly = computeBrandVerificationBadge({
    domainVerified: true,
    companyEmailVerified: false,
    businessVerificationStatus: 'PENDING',
  });
  assert.equal(dnsOnly.badge, 'VERIFICATION_PENDING');

  const emailVerified = computeBrandVerificationBadge({
    domainVerified: false,
    companyEmailVerified: true,
    businessVerificationStatus: 'PENDING',
  });
  assert.equal(emailVerified.badge, 'VERIFIED_BRAND');
  assert.equal(emailVerified.label, 'Verified Brand');
  assert.equal(emailVerified.subtext, 'Verified via company email');
});

test('OtpService: resend invalidation, workspace/website binding, replay, expiry & unavailable provider', async () => {
  process.env.OTP_RESEND_COOLDOWN_SECONDS = '0';
  process.env.OTP_EXPIRY_MINUTES = '5';
  process.env.OTP_MAX_ATTEMPTS = '3';

  const svc = new OtpService();
  const sentCodes = [];
  const testMailAdapter = async (msg) => {
    sentCodes.push(msg.otpCode);
    return true;
  };

  // 1. Unavailable provider fails closed
  await assert.rejects(
    () =>
      svc.generateAndSendOtp('0123456789abcdef0123456a', 'owner@techseva.in', 'EMAIL_VERIFICATION', {
        workspaceId: 'ws_1',
        websiteHostname: 'techseva.in',
        requireConfiguredProvider: true,
        testMailAdapter: async () => false,
      }),
    /Email provider unavailable/i
  );

  // 2. Issue OTP #1 and resend OTP #2 -> OTP #1 is invalidated
  await svc.generateAndSendOtp('0123456789abcdef0123456a', 'owner@techseva.in', 'EMAIL_VERIFICATION', {
    workspaceId: 'ws_1',
    websiteHostname: 'techseva.in',
    testMailAdapter,
  });
  await svc.generateAndSendOtp('0123456789abcdef0123456a', 'owner@techseva.in', 'EMAIL_VERIFICATION', {
    workspaceId: 'ws_1',
    websiteHostname: 'techseva.in',
    testMailAdapter,
  });
  assert.equal(sentCodes.length, 2);

  // Old code #1 must fail
  await assert.rejects(
    () =>
      svc.verifyOtp('0123456789abcdef0123456a', sentCodes[0], 'EMAIL_VERIFICATION', {
        targetEmail: 'owner@techseva.in',
        workspaceId: 'ws_1',
        websiteHostname: 'techseva.in',
      }),
    /Incorrect verification code/i
  );

  // Cross-workspace binding must fail
  await assert.rejects(
    () =>
      svc.verifyOtp('0123456789abcdef0123456a', sentCodes[1], 'EMAIL_VERIFICATION', {
        targetEmail: 'owner@techseva.in',
        workspaceId: 'ws_other',
        websiteHostname: 'techseva.in',
      }),
    /workspace/i
  );

  // Website hostname change must fail
  await assert.rejects(
    () =>
      svc.verifyOtp('0123456789abcdef0123456a', sentCodes[1], 'EMAIL_VERIFICATION', {
        targetEmail: 'owner@techseva.in',
        workspaceId: 'ws_1',
        websiteHostname: 'other.in',
      }),
    /website changed/i
  );

  // Valid code #2 succeeds once, replay fails
  const ok = await svc.verifyOtp('0123456789abcdef0123456a', sentCodes[1], 'EMAIL_VERIFICATION', {
    targetEmail: 'owner@techseva.in',
    workspaceId: 'ws_1',
    websiteHostname: 'techseva.in',
  });
  assert.equal(ok, true);

  await assert.rejects(
    () =>
      svc.verifyOtp('0123456789abcdef0123456a', sentCodes[1], 'EMAIL_VERIFICATION', {
        targetEmail: 'owner@techseva.in',
        workspaceId: 'ws_1',
        websiteHostname: 'techseva.in',
      }),
    /expired or was not requested/i
  );
});

test('Booking Eligibility: verified brand with DNS pending passes; unverified & mismatched workspace blocked', async (t) => {
  if (!process.env.MONGODB_URI || process.env.MONGODB_URI.includes('USER:PASSWORD')) {
    t.skip('MONGODB_URI not configured');
    return;
  }

  const db = await getPaymentsMongoDb();
  const prev = await db.collection('pay_feature_flags').findOne({ key: 'FEATURE_BOOKINGS' });
  await db
    .collection('pay_feature_flags')
    .updateOne({ key: 'FEATURE_BOOKINGS' }, { $set: { key: 'FEATURE_BOOKINGS', enabled: true } }, { upsert: true });

  try {
    // 1. Verified brand via company email OTP, DNS pending
    const eligible = await evaluateBrandBookingEligibility({
      user: { id: 'u1', email: 'owner@techseva.in', role: 'BRAND', emailVerified: true },
      profile: {
        website: 'https://www.techseva.in',
        companyEmailVerified: true,
        domainVerified: false,
        verificationStatus: 'PENDING',
      },
    });
    assert.equal(eligible.eligible, true);
    assert.equal(eligible.code, 'ELIGIBLE');
    assert.equal(eligible.verificationMethod, 'COMPANY_EMAIL_OTP');

    // 2. Unverified brand gets BRAND_EMAIL_VERIFICATION_REQUIRED + Complete Verification CTA
    const unverified = await evaluateBrandBookingEligibility({
      user: { id: 'u2', email: 'owner@techseva.in', role: 'BRAND', emailVerified: false },
      profile: {
        website: 'https://www.techseva.in',
        companyEmailVerified: false,
        domainVerified: true,
        verificationStatus: 'PENDING',
      },
    });
    assert.equal(unverified.eligible, false);
    assert.equal(unverified.code, 'BRAND_EMAIL_VERIFICATION_REQUIRED');
    assert.equal(unverified.nextActionLabel, 'Complete Verification');

    // 3. Switched workspace with different website domain -> blocked
    const switchedWorkspace = await evaluateBrandBookingEligibility({
      user: { id: 'u1', email: 'owner@techseva.in', role: 'BRAND', emailVerified: true },
      profile: {
        website: 'https://otherbrand.com',
        companyEmailVerified: true,
        domainVerified: false,
        verificationStatus: 'PENDING',
      },
    });
    assert.equal(switchedWorkspace.eligible, false);
    assert.equal(switchedWorkspace.code, 'BRAND_EMAIL_VERIFICATION_REQUIRED');
  } finally {
    if (prev) {
      await db.collection('pay_feature_flags').replaceOne({ key: 'FEATURE_BOOKINGS' }, prev);
    } else {
      await db.collection('pay_feature_flags').deleteOne({ key: 'FEATURE_BOOKINGS' });
    }
    await closePaymentsDb();
  }
});
