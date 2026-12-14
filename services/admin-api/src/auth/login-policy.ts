import crypto from 'node:crypto';
import type { AdminApiConfig } from '../config';
import type { StaffSessionState, StaffStore } from '../domain/staff-store';
import type { VerifiedGoogleClaims } from './google-oidc';

export type AdminLoginOutcome =
  | {
      ok: true;
      nextStep: 'enroll' | 'passkey';
      staffId: string;
      sessionToken: string;
    }
  | {
      ok: false;
      errorCode: 'denied' | 'suspended' | 'invite_invalid';
    };

export function hashOpaqueToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export function maskGoogleSub(sub: string): string {
  if (sub.length <= 8) return '***';
  return `${sub.slice(0, 4)}***${sub.slice(-4)}`;
}

function logOidcDenial(reason: string, sub: string, extra?: Record<string, unknown>) {
  console.warn(
    '[admin-oidc-denied]',
    JSON.stringify({
      reason,
      maskedSub: maskGoogleSub(sub),
      ...extra,
    })
  );
}

export async function evaluateGoogleAdminLogin(opts: {
  claims: VerifiedGoogleClaims;
  inviteToken?: string;
  ipHash: string;
  userAgent?: string;
  requestId?: string;
  config: AdminApiConfig;
  store: StaffStore;
}): Promise<AdminLoginOutcome> {
  const { claims, inviteToken, config, store } = opts;

  if (config.identityMode === 'workspace_domain') {
    if (claims.hd !== config.allowedGoogleDomain) {
      logOidcDenial('DOMAIN_MISMATCH', claims.sub);
      await store.appendAuditLog({
        action: 'ADMIN_OIDC_LOGIN_DENIED',
        targetType: 'google_sub',
        targetId: claims.sub,
        reason: 'DOMAIN_MISMATCH',
        ipHash: opts.ipHash,
        requestId: opts.requestId,
      });
      return { ok: false, errorCode: 'denied' };
    }
  }

  let staffAccount = null;

  if (inviteToken) {
    const inv = await store.findInvitationByTokenHash(hashOpaqueToken(inviteToken));
    const now = new Date();
    if (
      !inv ||
      inv.usedAt ||
      inv.expiresAt.getTime() <= now.getTime() ||
      (inv.requiresDualApproval && !inv.approvedBy) ||
      inv.email.toLowerCase() !== claims.email.toLowerCase()
    ) {
      await store.appendAuditLog({
        action: 'ADMIN_OIDC_LOGIN_DENIED',
        targetType: 'invitation',
        targetId: inv?.id ?? 'unknown',
        reason: 'INVITE_INVALID_OR_EMAIL_MISMATCH',
        ipHash: opts.ipHash,
        requestId: opts.requestId,
      });
      return { ok: false, errorCode: 'invite_invalid' };
    }

    if (
      config.identityMode === 'allowlist_sub' &&
      !config.allowlistedGoogleSubs.includes(claims.sub)
    ) {
      logOidcDenial('SUB_NOT_ALLOWLISTED', claims.sub);
      await store.appendAuditLog({
        action: 'ADMIN_OIDC_LOGIN_DENIED',
        targetType: 'google_sub',
        targetId: claims.sub,
        reason: 'SUB_NOT_ALLOWLISTED',
        ipHash: opts.ipHash,
        requestId: opts.requestId,
      });
      return { ok: false, errorCode: 'denied' };
    }

    const existingIdentity = await store.findIdentityByGoogleSub(claims.sub);
    if (existingIdentity) {
      await store.appendAuditLog({
        action: 'ADMIN_OIDC_LOGIN_DENIED',
        targetType: 'invitation',
        targetId: inv.id,
        reason: 'SUB_ALREADY_BOUND',
        ipHash: opts.ipHash,
        requestId: opts.requestId,
      });
      return { ok: false, errorCode: 'invite_invalid' };
    }

    staffAccount = await store.createStaffAccount({
      id: crypto.randomUUID(),
      email: claims.email,
      displayName: claims.name || claims.email,
      primaryRole: inv.role,
      status: 'PENDING_ENROLLMENT',
    });

    await store.bindGoogleIdentity({
      id: crypto.randomUUID(),
      staffId: staffAccount.id,
      googleSub: claims.sub,
      verifiedEmail: claims.email,
      hostedDomain: claims.hd ?? null,
    });
    await store.markInvitationUsed(inv.id, now);
    await store.appendAuditLog({
      actorStaffId: staffAccount.id,
      action: 'ADMIN_INVITE_BOUND',
      targetType: 'staff_account',
      targetId: staffAccount.id,
      ipHash: opts.ipHash,
      requestId: opts.requestId,
    });
  } else {
    // Strictly match returning staff by Google sub — never by email
    const identity = await store.findIdentityByGoogleSub(claims.sub);
    if (!identity) {
      logOidcDenial('UNINVITED_OR_UNBOUND_SUB', claims.sub);
      await store.appendAuditLog({
        action: 'ADMIN_OIDC_LOGIN_DENIED',
        targetType: 'google_sub',
        targetId: claims.sub,
        reason: 'UNINVITED_OR_UNBOUND_SUB',
        ipHash: opts.ipHash,
        requestId: opts.requestId,
      });
      return { ok: false, errorCode: 'denied' };
    }

    if (
      config.identityMode === 'allowlist_sub' &&
      !config.allowlistedGoogleSubs.includes(claims.sub)
    ) {
      logOidcDenial('SUB_NOT_ALLOWLISTED', claims.sub);
      await store.appendAuditLog({
        actorStaffId: identity.staffId,
        action: 'ADMIN_OIDC_LOGIN_DENIED',
        targetType: 'google_sub',
        targetId: claims.sub,
        reason: 'SUB_NOT_ALLOWLISTED',
        ipHash: opts.ipHash,
        requestId: opts.requestId,
      });
      return { ok: false, errorCode: 'denied' };
    }

    staffAccount = await store.findAccountById(identity.staffId);
  }

  if (!staffAccount) {
    return { ok: false, errorCode: 'denied' };
  }

  if (staffAccount.status === 'SUSPENDED') {
    await store.appendAuditLog({
      actorStaffId: staffAccount.id,
      action: 'ADMIN_OIDC_LOGIN_DENIED',
      targetType: 'staff_account',
      targetId: staffAccount.id,
      reason: 'ACCOUNT_SUSPENDED',
      ipHash: opts.ipHash,
      requestId: opts.requestId,
    });
    return { ok: false, errorCode: 'suspended' };
  }

  const passkeyCount = await store.countActivePasskeys(staffAccount.id);
  const nextStep = passkeyCount >= 2 ? 'passkey' : 'enroll';
  const sessionState: StaffSessionState =
    nextStep === 'passkey' ? 'MFA_PENDING' : 'ENROLLMENT_REQUIRED';

  const rawSessionToken = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  await store.createSession({
    id: crypto.randomUUID(),
    staffId: staffAccount.id,
    tokenHash: hashOpaqueToken(rawSessionToken),
    state: sessionState,
    mfaVerifiedAt: null,
    stepUpUntil: null,
    ipHash: opts.ipHash,
    userAgent: opts.userAgent ?? null,
    idleExpiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    expiresAt: new Date(now.getTime() + 10 * 60 * 1000),
    revokedAt: null,
    createdAt: now,
  });

  await store.appendAuditLog({
    actorStaffId: staffAccount.id,
    action: 'ADMIN_OIDC_LOGIN_VERIFIED',
    targetType: 'staff_account',
    targetId: staffAccount.id,
    metadata: { nextStep },
    ipHash: opts.ipHash,
    requestId: opts.requestId,
  });

  return {
    ok: true,
    nextStep,
    staffId: staffAccount.id,
    sessionToken: rawSessionToken,
  };
}
