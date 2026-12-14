import crypto from 'node:crypto';
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import type { AdminApiConfig } from '../config';
import type {
  StaffAccount,
  StaffSessionRecord,
  StaffSessionState,
  StaffStore,
} from '../domain/staff-store';
import { hashOpaqueToken } from './login-policy';

const RP_NAME = 'Adzunova Admin Gateway';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const STEP_UP_TTL_MS = 5 * 60 * 1000;

export async function resolvePostPrimaryAuthStep(
  staffId: string,
  store: StaffStore,
  config: AdminApiConfig
): Promise<{
  nextStep: 'enroll' | 'passkey' | 'recovery';
  sessionState: StaffSessionState;
}> {
  const rpCount = await store.countActivePasskeysForRpId(staffId, config.webauthnRpId);
  if (rpCount >= 2) {
    return { nextStep: 'passkey', sessionState: 'MFA_PENDING' };
  }

  const totalCount = await store.countActivePasskeys(staffId);
  if (totalCount > 0) {
    return { nextStep: 'recovery', sessionState: 'RECOVERY_REQUIRED' };
  }

  return { nextStep: 'enroll', sessionState: 'ENROLLMENT_REQUIRED' };
}

export async function validateSessionToken(
  rawToken: string | undefined,
  opts: {
    allowedStates: StaffSessionState[];
    store: StaffStore;
    config: AdminApiConfig;
    now?: Date;
    touchIdle?: boolean;
  }
): Promise<{ session: StaffSessionRecord; account: StaffAccount } | null> {
  if (!rawToken) return null;
  const now = opts.now ?? new Date();
  const session = await opts.store.findSessionByTokenHash(hashOpaqueToken(rawToken));
  if (!session) return null;
  if (session.revokedAt) return null;
  if (!opts.allowedStates.includes(session.state)) return null;
  if (session.expiresAt.getTime() <= now.getTime()) return null;
  if (session.idleExpiresAt.getTime() <= now.getTime()) return null;

  const account = await opts.store.findAccountById(session.staffId);
  if (!account || account.status === 'SUSPENDED') return null;

  if (opts.touchIdle && session.state === 'ACTIVE') {
    const nextIdle = new Date(
      Math.min(session.expiresAt.getTime(), now.getTime() + opts.config.sessionIdleMs)
    );
    await opts.store.touchSessionActivity(session.id, nextIdle);
    session.idleExpiresAt = nextIdle;
  }

  return { session, account };
}

export async function promoteToActiveSession(opts: {
  oldSessionId: string;
  staffId: string;
  ipHash: string;
  userAgent?: string | null;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}): Promise<{ rawSessionToken: string; sessionId: string }> {
  const now = opts.now ?? new Date();
  await opts.store.revokeSession(opts.oldSessionId, now);

  const active = await opts.store.listActiveSessions(opts.staffId, now);
  if (active.length >= opts.config.maxConcurrentSessions) {
    const toRevoke = active.length - opts.config.maxConcurrentSessions + 1;
    for (let i = 0; i < toRevoke; i++) {
      await opts.store.revokeSession(active[i].id, now);
    }
  }

  const rawSessionToken = crypto.randomBytes(32).toString('base64url');
  const sessionId = crypto.randomUUID();

  await opts.store.createSession({
    id: sessionId,
    staffId: opts.staffId,
    tokenHash: hashOpaqueToken(rawSessionToken),
    state: 'ACTIVE',
    mfaVerifiedAt: now,
    stepUpUntil: new Date(now.getTime() + STEP_UP_TTL_MS),
    ipHash: opts.ipHash,
    userAgent: opts.userAgent ?? null,
    idleExpiresAt: new Date(now.getTime() + opts.config.sessionIdleMs),
    expiresAt: new Date(now.getTime() + opts.config.sessionAbsoluteMs),
    revokedAt: null,
    createdAt: now,
  });

  return { rawSessionToken, sessionId };
}

export async function createRegistrationChallenge(opts: {
  account: StaffAccount;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}) {
  const now = opts.now ?? new Date();
  const existing = await opts.store.listActivePasskeysForRpId(
    opts.account.id,
    opts.config.webauthnRpId
  );

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: opts.config.webauthnRpId,
    userName: opts.account.email,
    userDisplayName: opts.account.displayName,
    excludeCredentials: existing.map((cred) => ({
      id: cred.credentialId,
      transports: cred.transports as AuthenticatorTransport[],
    })),
    authenticatorSelection: {
      residentKey: 'preferred',
      userVerification: 'required',
    },
  });

  await opts.store.saveWebAuthnChallenge({
    id: crypto.randomUUID(),
    staffId: opts.account.id,
    purpose: 'registration',
    challenge: options.challenge,
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
    usedAt: null,
    createdAt: now,
  });

  return options;
}

export async function completeRegistrationChallenge(opts: {
  session: StaffSessionRecord;
  account: StaffAccount;
  response: RegistrationResponseJSON;
  label: string;
  isHardwareKey: boolean;
  ipHash: string;
  userAgent?: string;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}): Promise<{
  verified: boolean;
  passkeyCount: number;
  activatedSessionToken?: string;
}> {
  const now = opts.now ?? new Date();
  const challenge = await opts.store.consumeLatestWebAuthnChallenge(
    opts.account.id,
    'registration',
    now
  );
  if (!challenge) {
    throw new Error('WEBAUTHN_CHALLENGE_EXPIRED');
  }

  const verification = await verifyRegistrationResponse({
    response: opts.response,
    expectedChallenge: challenge.challenge,
    expectedOrigin: opts.config.webauthnOrigin,
    expectedRPID: opts.config.webauthnRpId,
    requireUserVerification: true,
  });

  if (!verification.verified || !verification.registrationInfo) {
    throw new Error('WEBAUTHN_REGISTRATION_FAILED');
  }

  const { credential, credentialDeviceType, credentialBackedUp } =
    verification.registrationInfo;

  await opts.store.savePasskey({
    id: crypto.randomUUID(),
    staffId: opts.account.id,
    credentialId: credential.id,
    publicKey: new Uint8Array(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ?? [],
    deviceType: credentialDeviceType,
    backedUp: credentialBackedUp,
    isHardwareKey: opts.isHardwareKey,
    label: opts.label.trim().slice(0, 80) || 'Security Key',
    rpId: opts.config.webauthnRpId,
    origin: opts.config.webauthnOrigin,
    revokedAt: null,
    lastUsedAt: now,
    createdAt: now,
  });

  const passkeyCount = await opts.store.countActivePasskeysForRpId(
    opts.account.id,
    opts.config.webauthnRpId
  );
  await opts.store.appendAuditLog({
    actorStaffId: opts.account.id,
    action: 'ADMIN_PASSKEY_ENROLLED',
    targetType: 'webauthn_credential',
    targetId: credential.id,
    metadata: {
      passkeyCount,
      rpId: opts.config.webauthnRpId,
      isHardwareKey: opts.isHardwareKey,
    },
    ipHash: opts.ipHash,
  });

  let activatedSessionToken: string | undefined;
  if (passkeyCount >= 2 && opts.session.state === 'ENROLLMENT_REQUIRED') {
    const revokedLegacyCount = await opts.store.revokePasskeysNotMatchingRpId(
      opts.account.id,
      opts.config.webauthnRpId,
      now
    );
    if (revokedLegacyCount > 0) {
      await opts.store.appendAuditLog({
        actorStaffId: opts.account.id,
        action: 'ADMIN_PASSKEY_MIGRATION_COMPLETED',
        targetType: 'staff_account',
        targetId: opts.account.id,
        metadata: {
          revokedLegacyCount,
          newRpId: opts.config.webauthnRpId,
        },
        ipHash: opts.ipHash,
      });
    }
    await opts.store.activateStaffAccount(opts.account.id, now);
    const bootstrapState = await opts.store.getBootstrapState();
    if (bootstrapState && !bootstrapState.disabled) {
      await opts.store.completeBootstrap(now);
    }
    const promoted = await promoteToActiveSession({
      oldSessionId: opts.session.id,
      staffId: opts.account.id,
      ipHash: opts.ipHash,
      userAgent: opts.userAgent,
      store: opts.store,
      config: opts.config,
      now,
    });
    activatedSessionToken = promoted.rawSessionToken;
  }

  return {
    verified: true,
    passkeyCount,
    activatedSessionToken,
  };
}

export async function createAuthenticationChallenge(opts: {
  account: StaffAccount;
  purpose: 'authentication' | 'step_up';
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}) {
  const now = opts.now ?? new Date();
  const credentials = await opts.store.listActivePasskeysForRpId(
    opts.account.id,
    opts.config.webauthnRpId
  );
  if (credentials.length === 0) {
    throw new Error('NO_PASSKEYS_ENROLLED');
  }

  const options = await generateAuthenticationOptions({
    rpID: opts.config.webauthnRpId,
    allowCredentials: credentials.map((c) => ({
      id: c.credentialId,
      transports: c.transports as AuthenticatorTransport[],
    })),
    userVerification: 'required',
  });

  await opts.store.saveWebAuthnChallenge({
    id: crypto.randomUUID(),
    staffId: opts.account.id,
    purpose: opts.purpose,
    challenge: options.challenge,
    expiresAt: new Date(now.getTime() + CHALLENGE_TTL_MS),
    usedAt: null,
    createdAt: now,
  });

  return options;
}

export async function completeAuthenticationChallenge(opts: {
  session: StaffSessionRecord;
  account: StaffAccount;
  purpose: 'authentication' | 'step_up';
  response: AuthenticationResponseJSON;
  ipHash: string;
  userAgent?: string;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}): Promise<{ verified: boolean; activatedSessionToken?: string; stepUpUntil?: Date }> {
  const now = opts.now ?? new Date();
  const challenge = await opts.store.consumeLatestWebAuthnChallenge(
    opts.account.id,
    opts.purpose,
    now
  );
  if (!challenge) {
    throw new Error('WEBAUTHN_CHALLENGE_EXPIRED');
  }

  const cred = await opts.store.findPasskeyByCredentialId(opts.response.id);
  if (!cred || cred.staffId !== opts.account.id) {
    throw new Error('WEBAUTHN_CREDENTIAL_NOT_FOUND');
  }

  const verification = await verifyAuthenticationResponse({
    response: opts.response,
    expectedChallenge: challenge.challenge,
    expectedOrigin: opts.config.webauthnOrigin,
    expectedRPID: opts.config.webauthnRpId,
    credential: {
      id: cred.credentialId,
      publicKey: new Uint8Array(cred.publicKey),
      counter: cred.counter,
      transports: cred.transports as AuthenticatorTransport[],
    },
    requireUserVerification: true,
  });

  if (!verification.verified || !verification.authenticationInfo) {
    throw new Error('WEBAUTHN_AUTH_FAILED');
  }

  await opts.store.updatePasskeyCounter(
    cred.credentialId,
    verification.authenticationInfo.newCounter,
    now
  );

  if (opts.purpose === 'step_up') {
    const stepUpUntil = new Date(now.getTime() + STEP_UP_TTL_MS);
    await opts.store.grantSessionStepUp(opts.session.id, stepUpUntil);
    await opts.store.appendAuditLog({
      actorStaffId: opts.account.id,
      action: 'ADMIN_STEP_UP_VERIFIED',
      targetType: 'staff_session',
      targetId: opts.session.id,
      ipHash: opts.ipHash,
    });
    return { verified: true, stepUpUntil };
  }

  await opts.store.activateStaffAccount(opts.account.id, now);
  const promoted = await promoteToActiveSession({
    oldSessionId: opts.session.id,
    staffId: opts.account.id,
    ipHash: opts.ipHash,
    userAgent: opts.userAgent,
    store: opts.store,
    config: opts.config,
    now,
  });

  await opts.store.appendAuditLog({
    actorStaffId: opts.account.id,
    action: 'ADMIN_PASSKEY_LOGIN_VERIFIED',
    targetType: 'staff_session',
    targetId: promoted.sessionId,
    ipHash: opts.ipHash,
  });

  return {
    verified: true,
    activatedSessionToken: promoted.rawSessionToken,
  };
}
