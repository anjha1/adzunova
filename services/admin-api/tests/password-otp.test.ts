import { describe, expect, it } from 'vitest';
import { hashOpaqueToken } from '../src/auth/login-policy';
import {
  completePasswordReset,
  initiatePasswordLogin,
  requestPasswordResetOtp,
  verifyPasswordLoginOtp,
  verifyPasswordResetOtp,
} from '../src/auth/password-auth-service';
import { loadConfig } from '../src/config';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';

describe('Password + Email OTP + Forgot Password Admin Auth', () => {
  it('supports forgot-password OTP reset, revokes prior sessions, and logs in with OTP -> passkey step', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({ NODE_ENV: 'test' });
    const sentOtps: Array<{ email: string; code: string; purpose: string }> = [];
    const emailSender = {
      async sendOtp(input: { toEmail: string; otpCode: string; purpose: string }) {
        sentOtps.push({ email: input.toEmail, code: input.otpCode, purpose: input.purpose });
        return true;
      },
    };

    const staff = await store.createStaffAccount({
      id: 'staff_pw_1',
      email: 'admin@adzunova.tech',
      displayName: 'Admin One',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });

    // Seed an active session that must be revoked on password reset
    await store.createSession({
      id: 'old_sess_1',
      staffId: staff.id,
      tokenHash: hashOpaqueToken('old_token_1'),
      state: 'ACTIVE',
      ipHash: 'ip_1',
      idleExpiresAt: new Date(Date.now() + 60_000),
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
    });

    // Unknown email returns silently without sending OTP (anti-enumeration)
    await requestPasswordResetOtp({
      email: 'stranger@example.com',
      ipHash: 'ip_1',
      store,
      emailSender,
    });
    expect(sentOtps).toHaveLength(0);

    // Valid staff email receives PASSWORD_RESET OTP
    await requestPasswordResetOtp({
      email: 'admin@adzunova.tech',
      ipHash: 'ip_1',
      store,
      emailSender,
    });
    expect(sentOtps).toHaveLength(1);
    expect(sentOtps[0].purpose).toBe('PASSWORD_RESET');

    // Verify reset OTP -> returns resetToken
    const resetOtpVerified = await verifyPasswordResetOtp({
      email: 'admin@adzunova.tech',
      otpCode: sentOtps[0].code,
      ipHash: 'ip_1',
      store,
      config,
    });
    expect(resetOtpVerified.ok).toBe(true);
    if (!resetOtpVerified.ok) throw new Error('Expected resetToken');

    // Short password rejected
    const weakReset = await completePasswordReset({
      email: 'admin@adzunova.tech',
      resetToken: resetOtpVerified.resetToken,
      newPassword: 'short',
      ipHash: 'ip_1',
      store,
      config,
    });
    expect(weakReset.ok).toBe(false);

    // Valid password reset succeeds and revokes old session
    const resetRes = await completePasswordReset({
      email: 'admin@adzunova.tech',
      resetToken: resetOtpVerified.resetToken,
      newPassword: 'VeryStrongAdminPassword#2026',
      ipHash: 'ip_1',
      store,
      config,
    });
    expect(resetRes).toEqual({ ok: true });
    expect(store.sessions.get('old_sess_1')?.state).toBe('REVOKED');

    // Wrong password fails
    const badPw = await initiatePasswordLogin({
      email: 'admin@adzunova.tech',
      password: 'WrongPassword123',
      ipHash: 'ip_1',
      store,
      emailSender,
    });
    expect(badPw).toEqual({ ok: false, errorCode: 'invalid_credentials' });

    // Correct password sends LOGIN_OTP
    const goodPw = await initiatePasswordLogin({
      email: 'admin@adzunova.tech',
      password: 'VeryStrongAdminPassword#2026',
      ipHash: 'ip_1',
      store,
      emailSender,
    });
    expect(goodPw).toEqual({ ok: true, maskedDeliveryEmail: 'a***@adzunova.tech' });
    expect(sentOtps).toHaveLength(2);
    expect(sentOtps[1].purpose).toBe('LOGIN_OTP');

    // Verify LOGIN_OTP -> proceeds to passkey enrollment/challenge
    const otpVerified = await verifyPasswordLoginOtp({
      email: 'admin@adzunova.tech',
      otpCode: sentOtps[1].code,
      ipHash: 'ip_1',
      store,
      config,
    });
    expect(otpVerified.ok).toBe(true);
    if (otpVerified.ok) {
      expect(otpVerified.nextStep).toBe('enroll');
      expect(otpVerified.sessionToken).toBeTruthy();
    }
  });
});
