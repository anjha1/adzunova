import crypto from 'node:crypto';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  createPreLoginToken,
  verifyGoogleIdToken,
  verifyPreLoginToken,
} from '../src/auth/google-oidc';
import { evaluateGoogleAdminLogin, hashOpaqueToken } from '../src/auth/login-policy';
import { assertIdentityModeAllowed, loadConfig } from '../src/config';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';

describe('Phase 2: Google OIDC, PKCE & Identity Mode Policy', () => {
  it('generates valid S256 PKCE pairs and round-trips pre-login tokens', async () => {
    const { codeVerifier, codeChallenge } = createPkcePair();
    const expected = crypto.createHash('sha256').update(codeVerifier).digest('base64url');
    expect(codeChallenge).toBe(expected);

    const secret = 'test-secret-for-prelogin-token-32chars-min';
    const token = await createPreLoginToken(
      { state: 'st_1', nonce: 'nn_1', codeVerifier, inviteToken: 'inv_1' },
      secret
    );
    const decoded = await verifyPreLoginToken(token, secret);
    expect(decoded.state).toBe('st_1');
    expect(decoded.nonce).toBe('nn_1');
    expect(decoded.codeVerifier).toBe(codeVerifier);
    expect(decoded.inviteToken).toBe('inv_1');

    const url = new URL(
      buildGoogleAuthorizationUrl({
        clientId: 'client-123',
        redirectUri: 'https://admin.adzunova.tech/api/auth/google/callback',
        state: 'st_1',
        nonce: 'nn_1',
        codeChallenge,
        identityMode: 'workspace_domain',
        allowedGoogleDomain: 'adzunova.tech',
      })
    );
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('prompt')).toBe('select_account');
    expect(url.searchParams.get('hd')).toBe('adzunova.tech');
  });

  it('verifies Google ID tokens against JWKS and rejects bad aud/iss/nonce/unverified email', async () => {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    jwk.kid = 'key-1';
    jwk.use = 'sig';
    jwk.alg = 'RS256';
    const jwks = createLocalJWKSet({ keys: [jwk] });

    const signToken = (claims: Record<string, unknown>, iss = 'https://accounts.google.com', aud = 'admin-client') =>
      new SignJWT(claims)
        .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
        .setIssuedAt()
        .setExpirationTime('5m')
        .setIssuer(iss)
        .setAudience(aud)
        .sign(privateKey);

    const validJwt = await signToken({
      sub: 'sub_123',
      email: 'Founder@Adzunova.Tech',
      email_verified: true,
      nonce: 'nonce_ok',
      hd: 'adzunova.tech',
      name: 'Founder',
    });

    const verified = await verifyGoogleIdToken(validJwt, {
      clientId: 'admin-client',
      expectedNonce: 'nonce_ok',
      jwks,
    });
    expect(verified.sub).toBe('sub_123');
    expect(verified.email).toBe('founder@adzunova.tech');
    expect(verified.hd).toBe('adzunova.tech');

    const badNonceJwt = await signToken({
      sub: 'sub_123',
      email: 'founder@adzunova.tech',
      email_verified: true,
      nonce: 'wrong_nonce',
    });
    await expect(
      verifyGoogleIdToken(badNonceJwt, {
        clientId: 'admin-client',
        expectedNonce: 'nonce_ok',
        jwks,
      })
    ).rejects.toThrow('GOOGLE_NONCE_MISMATCH');

    const unverifiedEmailJwt = await signToken({
      sub: 'sub_123',
      email: 'founder@adzunova.tech',
      email_verified: false,
      nonce: 'nonce_ok',
    });
    await expect(
      verifyGoogleIdToken(unverifiedEmailJwt, {
        clientId: 'admin-client',
        expectedNonce: 'nonce_ok',
        jwks,
      })
    ).rejects.toThrow('GOOGLE_EMAIL_NOT_VERIFIED');

    const wrongAudJwt = await signToken(
      { sub: 'sub_123', email: 'founder@adzunova.tech', email_verified: true, nonce: 'nonce_ok' },
      'https://accounts.google.com',
      'public-web-client'
    );
    await expect(
      verifyGoogleIdToken(wrongAudJwt, {
        clientId: 'admin-client',
        expectedNonce: 'nonce_ok',
        jwks,
      })
    ).rejects.toThrow();
  });

  it('enforces startup guard on allowlist_sub for live money or multiple staff', () => {
    expect(() =>
      assertIdentityModeAllowed('allowlist_sub', { liveMoneyMode: false, activeStaffCount: 1 })
    ).not.toThrow();
    expect(() =>
      assertIdentityModeAllowed('allowlist_sub', { liveMoneyMode: true, activeStaffCount: 1 })
    ).toThrow('STARTUP_GUARD_FAILED');
    expect(() =>
      assertIdentityModeAllowed('allowlist_sub', { liveMoneyMode: false, activeStaffCount: 2 })
    ).toThrow('STARTUP_GUARD_FAILED');
    expect(() =>
      assertIdentityModeAllowed('workspace_domain', { liveMoneyMode: true, activeStaffCount: 5 })
    ).not.toThrow();
  });

  it('denies uninvited users, binds invite once, and matches subsequent logins strictly by sub', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_IDENTITY_MODE: 'allowlist_sub',
      ADMIN_ALLOWLIST_GOOGLE_SUBS: 'google_sub_founder',
    });

    // Uninvited user denied without creating any account
    const uninvited = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'google_sub_stranger',
        email: 'stranger@gmail.com',
        emailVerified: true,
      },
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(uninvited).toEqual({ ok: false, errorCode: 'denied' });
    expect(store.accounts.size).toBe(0);

    // Seed valid invitation
    const rawInvite = 'invite_secret_token_1';
    store.invitations.set('inv_1', {
      id: 'inv_1',
      email: 'achhutajha3@gmail.com',
      role: 'SUPER_ADMIN',
      tokenHash: hashOpaqueToken(rawInvite),
      expiresAt: new Date(Date.now() + 60_000),
      createdAt: new Date(),
    });

    // First sign-in binds Google sub and marks invite used
    const firstLogin = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'google_sub_founder',
        email: 'achhutajha3@gmail.com',
        emailVerified: true,
        name: 'Founder',
      },
      inviteToken: rawInvite,
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(firstLogin.ok).toBe(true);
    if (firstLogin.ok) {
      expect(firstLogin.nextStep).toBe('enroll');
    }
    expect(store.accounts.size).toBe(1);
    expect(store.invitations.get('inv_1')?.usedAt).toBeTruthy();

    // Reusing same invite fails
    const replayInvite = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'google_sub_founder',
        email: 'achhutajha3@gmail.com',
        emailVerified: true,
      },
      inviteToken: rawInvite,
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(replayInvite).toEqual({ ok: false, errorCode: 'invite_invalid' });

    // Returning login matches by sub even if display email differs
    const staffId = Array.from(store.accounts.keys())[0];
    store.passkeyCounts.set(staffId, 2);
    const secondLogin = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'google_sub_founder',
        email: 'renamed@gmail.com',
        emailVerified: true,
      },
      ipHash: 'ip_2',
      config,
      store,
    });
    expect(secondLogin.ok).toBe(true);
    if (secondLogin.ok) {
      expect(secondLogin.nextStep).toBe('passkey');
    }

    // Suspended staff returns suspended
    const acct = store.accounts.get(staffId)!;
    acct.status = 'SUSPENDED';
    const suspended = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'google_sub_founder',
        email: 'achhutajha3@gmail.com',
        emailVerified: true,
      },
      ipHash: 'ip_2',
      config,
      store,
    });
    expect(suspended).toEqual({ ok: false, errorCode: 'suspended' });
  });

  it('rejects personal gmail in workspace_domain mode', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_IDENTITY_MODE: 'workspace_domain',
      ADMIN_ALLOWED_GOOGLE_DOMAIN: 'adzunova.tech',
    });

    const res = await evaluateGoogleAdminLogin({
      claims: {
        sub: 'sub_personal',
        email: 'user@gmail.com',
        emailVerified: true,
      },
      ipHash: 'ip_1',
      config,
      store,
    });
    expect(res).toEqual({ ok: false, errorCode: 'denied' });
  });
});
