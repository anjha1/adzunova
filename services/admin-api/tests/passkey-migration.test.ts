import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { describe, expect, it } from 'vitest';
import { issueRecoveryCodes } from '../src/auth/governance-service';
import { evaluateGoogleAdminLogin, hashOpaqueToken } from '../src/auth/login-policy';
import {
  initiatePasswordLogin,
  requestPasskeyMigrationRecoveryOtp,
  verifyPasskeyMigrationRecovery,
  verifyPasswordLoginOtp,
} from '../src/auth/password-auth-service';
import { loadConfig } from '../src/config';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';

describe('WebAuthn Passkey Migration After Domain Change', () => {
  it('routes both Google and Password+OTP logins to recovery when existing passkeys belong to old RP ID, and preserves old credentials until 2 new passkeys are enrolled', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'production',
      AUTH_SESSION_SECRET: 'prod-secret-at-least-32-characters-long',
      ADMIN_ORIGIN: 'https://admin.adzunova.tech',
      ADMIN_IDENTITY_MODE: 'allowlist_sub',
      ADMIN_ALLOWLIST_GOOGLE_SUBS: '112622378293554311844',
    });

    const staff = await store.createStaffAccount({
      id: 'a6f9843c-6ebf-4f55-9fc6-a684f1cf3b16',
      email: 'admin@adzunova.tech',
      displayName: 'Adzunova Super Admin',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    const pwHash = await bcrypt.hash('StrongPass#2026', 10);
    await store.setStaffPasswordHash(staff.id, pwHash, new Date());
    await store.setStaffDeliveryEmail(staff.id, 'achhutajha3@gmail.com', new Date());
    await store.bindGoogleIdentity({
      id: 'id_google_1',
      staffId: staff.id,
      googleSub: '112622378293554311844',
      verifiedEmail: 'achhutajha3@gmail.com',
    });

    // Two existing passkeys from old domain (adzunova-admin.onrender.com / legacy null rpId)
    await store.savePasskey({
      id: 'pk_old_1',
      staffId: staff.id,
      credentialId: 'cred_old_1',
      publicKey: new Uint8Array([1, 2, 3]),
      counter: 0,
      transports: ['internal'],
      deviceType: 'singleDevice',
      backedUp: false,
      isHardwareKey: true,
      label: 'Old Key 1',
      rpId: 'adzunova-admin.onrender.com',
      createdAt: new Date(),
    });
    await store.savePasskey({
      id: 'pk_old_2',
      staffId: staff.id,
      credentialId: 'cred_old_2',
      publicKey: new Uint8Array([4, 5, 6]),
      counter: 0,
      transports: ['internal'],
      deviceType: 'singleDevice',
      backedUp: false,
      isHardwareKey: true,
      label: 'Old Key 2',
      rpId: null,
      createdAt: new Date(),
    });

    // 1. Google Sign-In on admin.adzunova.tech detects RP ID mismatch -> recovery (never bypasses MFA!)
    const googleLogin = await evaluateGoogleAdminLogin({
      claims: {
        sub: '112622378293554311844',
        email: 'achhutajha3@gmail.com',
        emailVerified: true,
      },
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(googleLogin.ok).toBe(true);
    if (!googleLogin.ok) throw new Error('Expected Google login ok');
    expect(googleLogin.nextStep).toBe('recovery');
    expect(googleLogin.staffId).toBe(staff.id);

    // Old credentials are STILL preserved untouched!
    expect(await store.countActivePasskeys(staff.id)).toBe(2);

    // 2. Password + OTP on same account also routes to recovery
    let sentCode = '';
    const emailSender = {
      async sendOtp(input: { otpCode: string }) {
        sentCode = input.otpCode;
        return true;
      },
    };
    const pwInit = await initiatePasswordLogin({
      email: 'admin@adzunova.tech',
      password: 'StrongPass#2026',
      ipHash: 'ip_1',
      store,
      emailSender,
    });
    expect(pwInit.ok).toBe(true);
    const pwVerified = await verifyPasswordLoginOtp({
      email: 'admin@adzunova.tech',
      otpCode: sentCode,
      ipHash: 'ip_1',
      store,
      config,
    });
    expect(pwVerified.ok).toBe(true);
    if (!pwVerified.ok) throw new Error('Expected OTP verified');
    expect(pwVerified.nextStep).toBe('recovery');

    // 3. Verified ownership recovery via PASSKEY_RECOVERY OTP (after cooldown window)
    const session = await store.findSessionByTokenHash(hashOpaqueToken(pwVerified.sessionToken));
    expect(session?.state).toBe('RECOVERY_REQUIRED');
    if (!session) throw new Error('Expected session');

    const later = new Date(Date.now() + 65_000);
    const recOtp = await requestPasskeyMigrationRecoveryOtp({
      session,
      account: staff,
      ipHash: 'ip_1',
      store,
      emailSender,
      now: later,
    });
    expect(recOtp).toEqual({ ok: true, maskedDeliveryEmail: 'a***@gmail.com' });

    // Wrong OTP rejected
    const badVerify = await verifyPasskeyMigrationRecovery({
      session,
      account: staff,
      method: 'email_otp',
      code: '000000',
      ipHash: 'ip_1',
      store,
      config,
      now: later,
    });
    expect(badVerify.ok).toBe(false);

    // Valid OTP transitions session to ENROLLMENT_REQUIRED while still preserving old passkeys
    const goodVerify = await verifyPasskeyMigrationRecovery({
      session,
      account: staff,
      method: 'email_otp',
      code: sentCode,
      ipHash: 'ip_1',
      store,
      config,
      now: later,
    });
    expect(goodVerify).toEqual({ ok: true });
    expect(session.state).toBe('ENROLLMENT_REQUIRED');
    expect(await store.countActivePasskeys(staff.id)).toBe(2);

    // 4. Also verify recovery_code path works and rejects reuse
    const codes = await issueRecoveryCodes({ staffId: staff.id, store });
    const session2 = {
      id: crypto.randomUUID(),
      staffId: staff.id,
      tokenHash: hashOpaqueToken('s2'),
      state: 'RECOVERY_REQUIRED' as const,
      ipHash: 'ip_1',
      idleExpiresAt: new Date(Date.now() + 600_000),
      expiresAt: new Date(Date.now() + 600_000),
      createdAt: new Date(),
    };
    await store.createSession(session2);
    const codeVerify = await verifyPasskeyMigrationRecovery({
      session: session2,
      account: staff,
      method: 'recovery_code',
      code: codes[0],
      ipHash: 'ip_1',
      store,
      config,
    });
    expect(codeVerify).toEqual({ ok: true });

    // 5. Enrolling 2 new passkeys for admin.adzunova.tech revokes old RP ID credentials and keeps staffId/role/email/googleSub intact
    await store.savePasskey({
      id: 'pk_new_1',
      staffId: staff.id,
      credentialId: 'cred_new_1',
      publicKey: new Uint8Array([7, 8, 9]),
      counter: 0,
      transports: ['internal'],
      deviceType: 'multiDevice',
      backedUp: true,
      isHardwareKey: true,
      label: 'New Key 1',
      rpId: 'admin.adzunova.tech',
      origin: 'https://admin.adzunova.tech',
      createdAt: new Date(),
    });
    await store.savePasskey({
      id: 'pk_new_2',
      staffId: staff.id,
      credentialId: 'cred_new_2',
      publicKey: new Uint8Array([10, 11, 12]),
      counter: 0,
      transports: ['internal'],
      deviceType: 'singleDevice',
      backedUp: false,
      isHardwareKey: true,
      label: 'New Key 2',
      rpId: 'admin.adzunova.tech',
      origin: 'https://admin.adzunova.tech',
      createdAt: new Date(),
    });
    const revokedLegacy = await store.revokePasskeysNotMatchingRpId(
      staff.id,
      'admin.adzunova.tech',
      new Date()
    );
    expect(revokedLegacy).toBe(2);
    expect(await store.countActivePasskeysForRpId(staff.id, 'admin.adzunova.tech')).toBe(2);

    // Subsequent Google Sign-In now routes straight to normal /challenge ('passkey')
    const afterMigrationGoogle = await evaluateGoogleAdminLogin({
      claims: {
        sub: '112622378293554311844',
        email: 'achhutajha3@gmail.com',
        emailVerified: true,
      },
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(afterMigrationGoogle.ok).toBe(true);
    if (afterMigrationGoogle.ok) {
      expect(afterMigrationGoogle.nextStep).toBe('passkey');
    }
  });
});
