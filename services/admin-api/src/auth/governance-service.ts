import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import type { AdminApiConfig } from '../config';
import type { StaffAccount, StaffSessionRecord, StaffStore } from '../domain/staff-store';
import { hashOpaqueToken } from './login-policy';
import { promoteToActiveSession } from './webauthn-service';

const PRIVILEGED_ROLES = new Set([
  'SUPER_ADMIN',
  'SECURITY_ADMIN',
  'FINANCE_APPROVER',
  'FINANCE_CONTROLLER',
]);

export async function generateBootstrapInvite(opts: {
  email: string;
  adminOrigin: string;
  store: StaffStore;
  now?: Date;
}): Promise<{ inviteUrl: string; expiresAt: Date }> {
  const now = opts.now ?? new Date();
  const state = await opts.store.getBootstrapState();
  const activeCount = await opts.store.countActiveStaff();

  if (state?.disabled || state?.completedAt || activeCount > 0) {
    throw new Error('BOOTSTRAP_PERMANENTLY_DISABLED');
  }

  const rawToken = crypto.randomBytes(32).toString('base64url');
  const tokenHash = hashOpaqueToken(rawToken);
  const expiresAt = new Date(now.getTime() + 15 * 60 * 1000);

  await opts.store.initBootstrap({
    tokenHash,
    email: opts.email,
    expiresAt,
    now,
  });

  await opts.store.createInvitation({
    id: crypto.randomUUID(),
    email: opts.email.toLowerCase(),
    role: 'SUPER_ADMIN',
    tokenHash,
    invitedBy: null,
    approvedBy: null,
    requiresDualApproval: false,
    expiresAt,
    usedAt: null,
    createdAt: now,
  });

  await opts.store.appendAuditLog({
    action: 'ADMIN_BOOTSTRAP_LINK_ISSUED',
    targetType: 'bootstrap',
    targetId: '1',
    metadata: { email: opts.email.toLowerCase() },
  });

  const inviteUrl = `${opts.adminOrigin.replace(/\/$/, '')}/login?invite=${encodeURIComponent(rawToken)}`;
  return { inviteUrl, expiresAt };
}

export async function bootstrapSuperAdminWithPassword(opts: {
  email: string;
  password: string;
  displayName?: string;
  store: StaffStore;
  now?: Date;
}): Promise<{ staffId: string; email: string }> {
  const now = opts.now ?? new Date();
  const state = await opts.store.getBootstrapState();
  const activeCount = await opts.store.countActiveStaff();

  if (state?.disabled || state?.completedAt || activeCount > 0) {
    throw new Error('BOOTSTRAP_PERMANENTLY_DISABLED');
  }

  const normalizedEmail = opts.email.trim().toLowerCase();
  const existing = await opts.store.findAccountByEmail(normalizedEmail);
  if (existing) {
    throw new Error('STAFF_ACCOUNT_ALREADY_EXISTS');
  }

  const passwordHash = await bcrypt.hash(opts.password, 12);
  const staffId = crypto.randomUUID();
  await opts.store.createStaffAccount({
    id: staffId,
    email: normalizedEmail,
    displayName: opts.displayName?.trim() || 'Super Admin',
    primaryRole: 'SUPER_ADMIN',
    status: 'PENDING_ENROLLMENT',
  });
  await opts.store.setStaffPasswordHash(staffId, passwordHash, now);
  await opts.store.completeBootstrap(now);
  await opts.store.appendAuditLog({
    actorStaffId: staffId,
    action: 'ADMIN_BOOTSTRAP_PASSWORD_CREATED',
    targetType: 'staff_account',
    targetId: staffId,
    metadata: { email: normalizedEmail },
  });

  return { staffId, email: normalizedEmail };
}

export async function createStaffInvitation(opts: {
  actor: StaffAccount;
  email: string;
  role: string;
  store: StaffStore;
  now?: Date;
}): Promise<{ invitationId: string; rawToken: string; requiresDualApproval: boolean }> {
  const now = opts.now ?? new Date();
  const normalizedRole = opts.role.toUpperCase();
  const requiresDualApproval = PRIVILEGED_ROLES.has(normalizedRole);
  const rawToken = crypto.randomBytes(32).toString('base64url');
  const invitationId = crypto.randomUUID();

  await opts.store.createInvitation({
    id: invitationId,
    email: opts.email.toLowerCase(),
    role: normalizedRole,
    tokenHash: hashOpaqueToken(rawToken),
    invitedBy: opts.actor.id,
    approvedBy: requiresDualApproval ? null : opts.actor.id,
    requiresDualApproval,
    expiresAt: new Date(now.getTime() + 48 * 60 * 60 * 1000),
    usedAt: null,
    createdAt: now,
  });

  await opts.store.appendAuditLog({
    actorStaffId: opts.actor.id,
    action: 'ADMIN_INVITATION_CREATED',
    targetType: 'staff_invitation',
    targetId: invitationId,
    metadata: { role: normalizedRole, requiresDualApproval },
  });

  return { invitationId, rawToken, requiresDualApproval };
}

export async function approveStaffInvitation(opts: {
  approver: StaffAccount;
  invitationId: string;
  store: StaffStore;
}): Promise<void> {
  const inv = await opts.store.findInvitationById(opts.invitationId);
  if (!inv) {
    throw new Error('INVITATION_NOT_FOUND');
  }
  if (inv.invitedBy && inv.invitedBy === opts.approver.id) {
    throw new Error('SELF_APPROVAL_FORBIDDEN');
  }
  if (inv.usedAt) {
    throw new Error('INVITATION_ALREADY_USED');
  }

  await opts.store.approveInvitation(inv.id, opts.approver.id);
  await opts.store.appendAuditLog({
    actorStaffId: opts.approver.id,
    action: 'ADMIN_INVITATION_APPROVED',
    targetType: 'staff_invitation',
    targetId: inv.id,
  });
}

export async function issueRecoveryCodes(opts: {
  staffId: string;
  store: StaffStore;
  now?: Date;
}): Promise<string[]> {
  const now = opts.now ?? new Date();
  const codes: string[] = [];
  const hashes: string[] = [];

  for (let i = 0; i < 8; i++) {
    const raw = crypto.randomBytes(6).toString('hex').toUpperCase();
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
    codes.push(formatted);
    hashes.push(hashOpaqueToken(formatted));
  }

  await opts.store.replaceRecoveryCodes(opts.staffId, hashes, now);
  await opts.store.appendAuditLog({
    actorStaffId: opts.staffId,
    action: 'ADMIN_RECOVERY_CODES_REGENERATED',
    targetType: 'staff_account',
    targetId: opts.staffId,
  });

  return codes;
}

export async function consumeRecoveryCodeLogin(opts: {
  session: StaffSessionRecord;
  account: StaffAccount;
  code: string;
  ipHash: string;
  userAgent?: string;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}): Promise<{ rawSessionToken: string }> {
  const now = opts.now ?? new Date();
  const normalized = opts.code.trim().toUpperCase();
  const consumed = await opts.store.consumeRecoveryCode(
    opts.account.id,
    hashOpaqueToken(normalized),
    now
  );

  if (!consumed) {
    await opts.store.appendAuditLog({
      actorStaffId: opts.account.id,
      action: 'ADMIN_RECOVERY_CODE_REJECTED',
      targetType: 'staff_account',
      targetId: opts.account.id,
      ipHash: opts.ipHash,
    });
    throw new Error('INVALID_RECOVERY_CODE');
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

  await opts.store.appendAuditLog({
    actorStaffId: opts.account.id,
    action: 'ADMIN_RECOVERY_CODE_USED',
    targetType: 'staff_session',
    targetId: promoted.sessionId,
    ipHash: opts.ipHash,
  });

  return { rawSessionToken: promoted.rawSessionToken };
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function activateBreakGlass(opts: {
  secretA: string;
  secretB: string;
  reason: string;
  ipHash: string;
  userAgent?: string;
  store: StaffStore;
  now?: Date;
}): Promise<{ incidentId: string; rawSessionToken: string; expiresAt: Date }> {
  const now = opts.now ?? new Date();
  const cfg = await opts.store.getBreakGlassConfig();
  if (!cfg) {
    throw new Error('BREAK_GLASS_NOT_CONFIGURED');
  }

  if (
    cfg.activatedAt &&
    !cfg.deactivatedAt &&
    cfg.expiresAt &&
    cfg.expiresAt.getTime() > now.getTime()
  ) {
    throw new Error('BREAK_GLASS_ALREADY_ACTIVE');
  }

  const hashA = hashOpaqueToken(opts.secretA.trim());
  const hashB = hashOpaqueToken(opts.secretB.trim());

  if (
    !timingSafeHexEqual(hashA, cfg.custodianAHash) ||
    !timingSafeHexEqual(hashB, cfg.custodianBHash)
  ) {
    await opts.store.appendAuditLog({
      action: 'ADMIN_BREAK_GLASS_DENIED',
      targetType: 'break_glass',
      targetId: cfg.id,
      reason: opts.reason,
      ipHash: opts.ipHash,
    });
    throw new Error('BREAK_GLASS_INVALID_CREDENTIALS');
  }

  const incidentId = `INC-BG-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const expiresAt = new Date(now.getTime() + 2 * 60 * 60 * 1000);
  await opts.store.activateBreakGlassRecord(cfg.id, incidentId, now, expiresAt);

  const bgAccountId = '00000000-0000-0000-0000-000000000001';
  const existingBg = await opts.store.findAccountById(bgAccountId);
  if (!existingBg) {
    await opts.store.createStaffAccount({
      id: bgAccountId,
      email: 'break-glass@adzunova.tech',
      displayName: 'Break-Glass Emergency Custodian',
      primaryRole: 'BREAK_GLASS',
      status: 'ACTIVE',
    });
  }

  const rawSessionToken = crypto.randomBytes(32).toString('base64url');
  await opts.store.createSession({
    id: crypto.randomUUID(),
    staffId: bgAccountId,
    tokenHash: hashOpaqueToken(rawSessionToken),
    state: 'ACTIVE',
    mfaVerifiedAt: now,
    stepUpUntil: null,
    ipHash: opts.ipHash,
    userAgent: opts.userAgent ?? null,
    idleExpiresAt: expiresAt,
    expiresAt,
    revokedAt: null,
    createdAt: now,
  });

  await opts.store.appendAuditLog({
    actorStaffId: bgAccountId,
    action: 'ADMIN_BREAK_GLASS_ACTIVATED',
    targetType: 'break_glass',
    targetId: incidentId,
    reason: opts.reason,
    ipHash: opts.ipHash,
    metadata: { expiresAt: expiresAt.toISOString() },
  });

  return { incidentId, rawSessionToken, expiresAt };
}

export async function revokeStaffPasskeyWithPolicy(opts: {
  staffId: string;
  credentialId: string;
  ipHash: string;
  store: StaffStore;
  now?: Date;
}): Promise<void> {
  const now = opts.now ?? new Date();
  const activeCount = await opts.store.countActivePasskeys(opts.staffId);
  if (activeCount <= 2) {
    throw new Error('MIN_TWO_PASSKEYS_REQUIRED');
  }

  const revoked = await opts.store.revokePasskey(opts.staffId, opts.credentialId, now);
  if (!revoked) {
    throw new Error('PASSKEY_NOT_FOUND');
  }

  await opts.store.appendAuditLog({
    actorStaffId: opts.staffId,
    action: 'ADMIN_PASSKEY_REVOKED',
    targetType: 'webauthn_credential',
    targetId: opts.credentialId,
    ipHash: opts.ipHash,
  });
}
