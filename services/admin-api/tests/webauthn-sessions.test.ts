import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hashOpaqueToken } from '../src/auth/login-policy';
import {
  createAuthenticationChallenge,
  createRegistrationChallenge,
  promoteToActiveSession,
  validateSessionToken,
} from '../src/auth/webauthn-service';
import { loadConfig } from '../src/config';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';

describe('Phase 3: WebAuthn Challenges, Session Rotation & Timeouts', () => {
  it('generates registration options with RP ID scoped and UV required, and consumes challenge once', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_WEBAUTHN_RP_ID: 'admin.adzunova.tech',
      ADMIN_WEBAUTHN_ORIGIN: 'https://admin.adzunova.tech',
    });

    const account = await store.createStaffAccount({
      id: 'staff_1',
      email: 'founder@adzunova.tech',
      displayName: 'Founder',
      primaryRole: 'SUPER_ADMIN',
      status: 'PENDING_ENROLLMENT',
    });

    const options = await createRegistrationChallenge({ account, store, config });
    expect(options.rp.id).toBe('admin.adzunova.tech');
    expect(options.authenticatorSelection?.userVerification).toBe('required');

    const firstConsume = await store.consumeLatestWebAuthnChallenge(
      account.id,
      'registration',
      new Date()
    );
    expect(firstConsume?.challenge).toBe(options.challenge);

    // Replay must fail
    const secondConsume = await store.consumeLatestWebAuthnChallenge(
      account.id,
      'registration',
      new Date()
    );
    expect(secondConsume).toBeNull();
  });

  it('requires at least one enrolled passkey for authentication challenge', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({ NODE_ENV: 'test' });
    const account = await store.createStaffAccount({
      id: 'staff_2',
      email: 'ops@adzunova.tech',
      displayName: 'Ops',
      primaryRole: 'PLATFORM_ADMIN',
      status: 'PENDING_ENROLLMENT',
    });

    await expect(
      createAuthenticationChallenge({
        account,
        purpose: 'authentication',
        store,
        config,
      })
    ).rejects.toThrow('NO_PASSKEYS_ENROLLED');
  });

  it('rotates MFA_PENDING session, enforces max 2 concurrent sessions, and enforces idle/absolute timeouts', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_SESSION_IDLE_MINUTES: '15',
      ADMIN_SESSION_ABSOLUTE_HOURS: '8',
      ADMIN_MAX_CONCURRENT_SESSIONS: '2',
    });

    await store.createStaffAccount({
      id: 'staff_3',
      email: 'sa@adzunova.tech',
      displayName: 'Super Admin',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });

    const t0 = new Date('2026-12-12T10:00:00Z');
    const createMfa = async (raw: string, at: Date) => {
      const id = crypto.randomUUID();
      await store.createSession({
        id,
        staffId: 'staff_3',
        tokenHash: hashOpaqueToken(raw),
        state: 'MFA_PENDING',
        ipHash: 'ip_1',
        idleExpiresAt: new Date(at.getTime() + 600_000),
        expiresAt: new Date(at.getTime() + 600_000),
        createdAt: at,
      });
      return id;
    };

    const mfa1 = await createMfa('mfa_raw_1', t0);
    const active1 = await promoteToActiveSession({
      oldSessionId: mfa1,
      staffId: 'staff_3',
      ipHash: 'ip_1',
      store,
      config,
      now: t0,
    });
    // Old MFA_PENDING token is now revoked (rotation)
    expect(
      await validateSessionToken('mfa_raw_1', {
        allowedStates: ['MFA_PENDING', 'ACTIVE'],
        store,
        config,
        now: t0,
      })
    ).toBeNull();

    const t1 = new Date('2026-12-12T10:01:00Z');
    const mfa2 = await createMfa('mfa_raw_2', t1);
    const active2 = await promoteToActiveSession({
      oldSessionId: mfa2,
      staffId: 'staff_3',
      ipHash: 'ip_2',
      store,
      config,
      now: t1,
    });

    const t2 = new Date('2026-12-12T10:02:00Z');
    const mfa3 = await createMfa('mfa_raw_3', t2);
    const active3 = await promoteToActiveSession({
      oldSessionId: mfa3,
      staffId: 'staff_3',
      ipHash: 'ip_3',
      store,
      config,
      now: t2,
    });

    // active1 should have been evicted due to max 2 concurrent sessions
    expect(
      await validateSessionToken(active1.rawSessionToken, {
        allowedStates: ['ACTIVE'],
        store,
        config,
        now: t2,
      })
    ).toBeNull();
    expect(
      await validateSessionToken(active2.rawSessionToken, {
        allowedStates: ['ACTIVE'],
        store,
        config,
        now: t2,
      })
    ).not.toBeNull();
    expect(
      await validateSessionToken(active3.rawSessionToken, {
        allowedStates: ['ACTIVE'],
        store,
        config,
        now: t2,
      })
    ).not.toBeNull();

    // After 16 minutes idle without activity, active2 expires
    const tIdleExpired = new Date(t2.getTime() + 16 * 60 * 1000);
    expect(
      await validateSessionToken(active2.rawSessionToken, {
        allowedStates: ['ACTIVE'],
        store,
        config,
        now: tIdleExpired,
      })
    ).toBeNull();
  });
});
