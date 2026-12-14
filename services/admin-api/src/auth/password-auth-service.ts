import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { jwtVerify, SignJWT } from 'jose';
import type { AdminApiConfig } from '../config';
import type { AdminOtpPurpose, StaffAccount, StaffSessionRecord, StaffStore } from '../domain/staff-store';
import { maskEmail, type AdminEmailSender } from '../notifications/email-otp-service';
import { hashOpaqueToken } from './login-policy';
import { resolvePostPrimaryAuthStep } from './webauthn-service';

const OTP_TTL_MS = 5 * 60 * 1000;
const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_ATTEMPTS = 5;

function generateSixDigitOtp(): string {
  return String(crypto.randomInt(100000, 1000000));
}

function timingSafeHexMatch(aHex: string, bHex: string): boolean {
  const a = Buffer.from(aHex, 'hex');
  const b = Buffer.from(bHex, 'hex');
  if (a.length === 0 || a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

async function issueOtp(opts: {
  staffId: string;
  loginEmail: string;
  deliveryEmail: string;
  purpose: AdminOtpPurpose;
  store: StaffStore;
  emailSender: AdminEmailSender;
  now: Date;
}): Promise<{ ok: true } | { ok: false; reason: 'cooldown' | 'email_unavailable'; retryAfterSeconds?: number }> {
  const existing = await opts.store.findLatestEmailOtp(
    opts.loginEmail.toLowerCase(),
    opts.purpose
  );
  if (existing) {
    const elapsedMs = opts.now.getTime() - existing.createdAt.getTime();
    if (elapsedMs < OTP_RESEND_COOLDOWN_MS) {
      return {
        ok: false,
        reason: 'cooldown',
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsedMs) / 1000)
        ),
      };
    }
  }

  const otpCode = generateSixDigitOtp();
  await opts.store.createEmailOtp({
    id: crypto.randomUUID(),
    staffId: opts.staffId,
    email: opts.loginEmail.toLowerCase(),
    purpose: opts.purpose,
    codeHash: hashOpaqueToken(otpCode),
    attempts: 0,
    expiresAt: new Date(opts.now.getTime() + OTP_TTL_MS),
    usedAt: null,
    createdAt: opts.now,
  });

  const sent = opts.emailSender.sendOtpDetailed
    ? (
        await opts.emailSender.sendOtpDetailed({
          toEmail: opts.deliveryEmail.toLowerCase(),
          otpCode,
          purpose: opts.purpose,
        })
      ).ok
    : await opts.emailSender.sendOtp({
        toEmail: opts.deliveryEmail.toLowerCase(),
        otpCode,
        purpose: opts.purpose,
      });

  if (!sent) {
    return { ok: false, reason: 'email_unavailable' };
  }
  return { ok: true };
}

async function verifyOtp(opts: {
  email: string;
  purpose: AdminOtpPurpose;
  otpCode: string;
  store: StaffStore;
  now: Date;
}): Promise<{ ok: true; staffId: string } | { ok: false; reason: string }> {
  const record = await opts.store.findLatestEmailOtp(opts.email.toLowerCase(), opts.purpose);
  if (!record) {
    return { ok: false, reason: 'OTP_NOT_FOUND' };
  }
  if (record.expiresAt.getTime() <= opts.now.getTime()) {
    return { ok: false, reason: 'OTP_EXPIRED' };
  }
  if (record.attempts >= MAX_OTP_ATTEMPTS) {
    return { ok: false, reason: 'OTP_MAX_ATTEMPTS' };
  }

  await opts.store.incrementEmailOtpAttempts(record.id);
  const candidateHash = hashOpaqueToken(opts.otpCode.trim());
  if (!timingSafeHexMatch(candidateHash, record.codeHash)) {
    return { ok: false, reason: 'OTP_MISMATCH' };
  }

  await opts.store.markEmailOtpUsed(record.id, opts.now);
  return { ok: true, staffId: record.staffId };
}

export async function initiatePasswordLogin(opts: {
  email: string;
  password: string;
  ipHash: string;
  store: StaffStore;
  emailSender: AdminEmailSender;
  now?: Date;
}): Promise<
  | { ok: true; maskedDeliveryEmail: string }
  | {
      ok: false;
      errorCode: 'invalid_credentials' | 'suspended' | 'email_unavailable' | 'resend_cooldown';
      retryAfterSeconds?: number;
    }
> {
  const now = opts.now ?? new Date();
  const account = await opts.store.findAccountByEmail(opts.email);

  if (!account || !account.passwordHash) {
    await opts.store.appendAuditLog({
      action: 'ADMIN_PASSWORD_LOGIN_DENIED',
      targetType: 'email',
      targetId: opts.email.toLowerCase(),
      reason: 'INVALID_OR_NO_PASSWORD',
      ipHash: opts.ipHash,
    });
    return { ok: false, errorCode: 'invalid_credentials' };
  }

  if (account.status === 'SUSPENDED') {
    await opts.store.appendAuditLog({
      actorStaffId: account.id,
      action: 'ADMIN_PASSWORD_LOGIN_DENIED',
      targetType: 'staff_account',
      targetId: account.id,
      reason: 'ACCOUNT_SUSPENDED',
      ipHash: opts.ipHash,
    });
    return { ok: false, errorCode: 'suspended' };
  }

  const passwordValid = await bcrypt.compare(opts.password, account.passwordHash);
  if (!passwordValid) {
    await opts.store.appendAuditLog({
      actorStaffId: account.id,
      action: 'ADMIN_PASSWORD_LOGIN_DENIED',
      targetType: 'staff_account',
      targetId: account.id,
      reason: 'WRONG_PASSWORD',
      ipHash: opts.ipHash,
    });
    return { ok: false, errorCode: 'invalid_credentials' };
  }

  const deliveryTarget = (account.deliveryEmail || account.email).toLowerCase();
  const issued = await issueOtp({
    staffId: account.id,
    loginEmail: account.email,
    deliveryEmail: deliveryTarget,
    purpose: 'LOGIN_OTP',
    store: opts.store,
    emailSender: opts.emailSender,
    now,
  });

  if (!issued.ok) {
    if (issued.reason === 'cooldown') {
      return {
        ok: false,
        errorCode: 'resend_cooldown',
        retryAfterSeconds: issued.retryAfterSeconds,
      };
    }
    return { ok: false, errorCode: 'email_unavailable' };
  }

  await opts.store.appendAuditLog({
    actorStaffId: account.id,
    action: 'ADMIN_PASSWORD_OTP_SENT',
    targetType: 'staff_account',
    targetId: account.id,
    metadata: { maskedDeliveryEmail: maskEmail(deliveryTarget) },
    ipHash: opts.ipHash,
  });

  return { ok: true, maskedDeliveryEmail: maskEmail(deliveryTarget) };
}

export async function resendPasswordLoginOtp(opts: {
  email: string;
  ipHash: string;
  store: StaffStore;
  emailSender: AdminEmailSender;
  now?: Date;
}): Promise<
  | { ok: true; maskedDeliveryEmail: string }
  | {
      ok: false;
      errorCode: 'resend_cooldown' | 'email_unavailable';
      retryAfterSeconds?: number;
    }
> {
  const now = opts.now ?? new Date();
  const account = await opts.store.findAccountByEmail(opts.email);
  if (!account || account.status === 'SUSPENDED') {
    // Anti-enumeration: return generic masked response
    return { ok: true, maskedDeliveryEmail: maskEmail(opts.email) };
  }

  const deliveryTarget = (account.deliveryEmail || account.email).toLowerCase();
  const issued = await issueOtp({
    staffId: account.id,
    loginEmail: account.email,
    deliveryEmail: deliveryTarget,
    purpose: 'LOGIN_OTP',
    store: opts.store,
    emailSender: opts.emailSender,
    now,
  });

  if (!issued.ok) {
    if (issued.reason === 'cooldown') {
      return {
        ok: false,
        errorCode: 'resend_cooldown',
        retryAfterSeconds: issued.retryAfterSeconds,
      };
    }
    return { ok: false, errorCode: 'email_unavailable' };
  }

  return { ok: true, maskedDeliveryEmail: maskEmail(deliveryTarget) };
}

export async function verifyPasswordLoginOtp(opts: {
  email: string;
  otpCode: string;
  ipHash: string;
  userAgent?: string;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}): Promise<
  | { ok: true; nextStep: 'enroll' | 'passkey' | 'recovery'; sessionToken: string }
  | { ok: false; errorCode: 'invalid_otp' | 'suspended' }
> {
  const now = opts.now ?? new Date();
  const verification = await verifyOtp({
    email: opts.email,
    purpose: 'LOGIN_OTP',
    otpCode: opts.otpCode,
    store: opts.store,
    now,
  });

  if (!verification.ok) {
    await opts.store.appendAuditLog({
      action: 'ADMIN_PASSWORD_OTP_REJECTED',
      targetType: 'email',
      targetId: opts.email.toLowerCase(),
      reason: verification.reason,
      ipHash: opts.ipHash,
    });
    return { ok: false, errorCode: 'invalid_otp' };
  }

  const account = await opts.store.findAccountById(verification.staffId);
  if (!account || account.status === 'SUSPENDED') {
    return { ok: false, errorCode: 'suspended' };
  }

  const { nextStep, sessionState } = await resolvePostPrimaryAuthStep(
    account.id,
    opts.store,
    opts.config
  );
  const sessionToken = crypto.randomBytes(32).toString('base64url');

  await opts.store.createSession({
    id: crypto.randomUUID(),
    staffId: account.id,
    tokenHash: hashOpaqueToken(sessionToken),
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

  await opts.store.appendAuditLog({
    actorStaffId: account.id,
    action: 'ADMIN_PASSWORD_OTP_VERIFIED',
    targetType: 'staff_account',
    targetId: account.id,
    metadata: { nextStep },
    ipHash: opts.ipHash,
  });

  return { ok: true, nextStep, sessionToken };
}

export async function requestPasswordResetOtp(opts: {
  email: string;
  ipHash: string;
  store: StaffStore;
  emailSender: AdminEmailSender;
  now?: Date;
}): Promise<{ ok: true }> {
  const now = opts.now ?? new Date();
  const account = await opts.store.findAccountByEmail(opts.email);
  if (!account || account.status === 'SUSPENDED') {
    // Anti-enumeration: return identical success shape
    return { ok: true };
  }

  const deliveryTarget = (account.deliveryEmail || account.email).toLowerCase();
  const issued = await issueOtp({
    staffId: account.id,
    loginEmail: account.email,
    deliveryEmail: deliveryTarget,
    purpose: 'PASSWORD_RESET',
    store: opts.store,
    emailSender: opts.emailSender,
    now,
  });

  if (issued.ok) {
    await opts.store.appendAuditLog({
      actorStaffId: account.id,
      action: 'ADMIN_PASSWORD_RESET_REQUESTED',
      targetType: 'staff_account',
      targetId: account.id,
      metadata: { maskedDeliveryEmail: maskEmail(deliveryTarget) },
      ipHash: opts.ipHash,
    });
  }

  return { ok: true };
}

export async function verifyPasswordResetOtp(opts: {
  email: string;
  otpCode: string;
  ipHash: string;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}): Promise<{ ok: true; resetToken: string } | { ok: false; error: string }> {
  const now = opts.now ?? new Date();
  const verification = await verifyOtp({
    email: opts.email,
    purpose: 'PASSWORD_RESET',
    otpCode: opts.otpCode,
    store: opts.store,
    now,
  });

  if (!verification.ok) {
    return { ok: false, error: 'Invalid or expired verification code.' };
  }

  const key = new TextEncoder().encode(opts.config.sessionSecret);
  const resetToken = await new SignJWT({
    staffId: verification.staffId,
    email: opts.email.toLowerCase(),
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime('10m')
    .setIssuer('adzunova-admin-gateway')
    .setAudience('adzunova-admin-pw-reset')
    .sign(key);

  await opts.store.appendAuditLog({
    actorStaffId: verification.staffId,
    action: 'ADMIN_PASSWORD_RESET_OTP_VERIFIED',
    targetType: 'staff_account',
    targetId: verification.staffId,
    ipHash: opts.ipHash,
  });

  return { ok: true, resetToken };
}

export async function completePasswordReset(opts: {
  email: string;
  otpCode?: string;
  resetToken?: string;
  newPassword: string;
  ipHash: string;
  store: StaffStore;
  config?: AdminApiConfig;
  now?: Date;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (opts.newPassword.length < 12) {
    return { ok: false, error: 'Admin password must be at least 12 characters long.' };
  }

  const now = opts.now ?? new Date();
  let staffId: string | null = null;

  if (opts.resetToken && opts.config) {
    try {
      const key = new TextEncoder().encode(opts.config.sessionSecret);
      const { payload } = await jwtVerify(opts.resetToken, key, {
        issuer: 'adzunova-admin-gateway',
        audience: 'adzunova-admin-pw-reset',
      });
      if (
        typeof payload.staffId === 'string' &&
        typeof payload.email === 'string' &&
        payload.email === opts.email.toLowerCase()
      ) {
        staffId = payload.staffId;
      }
    } catch {
      return { ok: false, error: 'Reset session expired. Please request a new code.' };
    }
  } else if (opts.otpCode) {
    const verification = await verifyOtp({
      email: opts.email,
      purpose: 'PASSWORD_RESET',
      otpCode: opts.otpCode,
      store: opts.store,
      now,
    });
    if (verification.ok) {
      staffId = verification.staffId;
    }
  }

  if (!staffId) {
    return { ok: false, error: 'Invalid or expired verification code.' };
  }

  const passwordHash = await bcrypt.hash(opts.newPassword, 12);
  await opts.store.setStaffPasswordHash(staffId, passwordHash, now);
  await opts.store.revokeAllSessions(staffId, now);
  await opts.store.appendAuditLog({
    actorStaffId: staffId,
    action: 'ADMIN_PASSWORD_RESET_COMPLETED',
    targetType: 'staff_account',
    targetId: staffId,
    ipHash: opts.ipHash,
  });

  return { ok: true };
}

export async function requestPasskeyMigrationRecoveryOtp(opts: {
  session: StaffSessionRecord;
  account: StaffAccount;
  ipHash: string;
  store: StaffStore;
  emailSender: AdminEmailSender;
  now?: Date;
}): Promise<
  | { ok: true; maskedDeliveryEmail: string }
  | { ok: false; errorCode: 'resend_cooldown' | 'email_unavailable'; retryAfterSeconds?: number }
> {
  const now = opts.now ?? new Date();
  const deliveryTarget = (opts.account.deliveryEmail || opts.account.email).toLowerCase();
  const issued = await issueOtp({
    staffId: opts.account.id,
    loginEmail: opts.account.email,
    deliveryEmail: deliveryTarget,
    purpose: 'PASSKEY_RECOVERY',
    store: opts.store,
    emailSender: opts.emailSender,
    now,
  });

  if (!issued.ok) {
    return issued.reason === 'cooldown'
      ? { ok: false, errorCode: 'resend_cooldown', retryAfterSeconds: issued.retryAfterSeconds }
      : { ok: false, errorCode: 'email_unavailable' };
  }

  await opts.store.appendAuditLog({
    actorStaffId: opts.account.id,
    action: 'ADMIN_PASSKEY_RECOVERY_OTP_SENT',
    targetType: 'staff_session',
    targetId: opts.session.id,
    metadata: { maskedDeliveryEmail: maskEmail(deliveryTarget) },
    ipHash: opts.ipHash,
  });

  return { ok: true, maskedDeliveryEmail: maskEmail(deliveryTarget) };
}

export async function verifyPasskeyMigrationRecovery(opts: {
  session: StaffSessionRecord;
  account: StaffAccount;
  method: 'recovery_code' | 'email_otp';
  code: string;
  ipHash: string;
  store: StaffStore;
  config: AdminApiConfig;
  now?: Date;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const now = opts.now ?? new Date();

  if (opts.method === 'recovery_code') {
    const consumed = await opts.store.consumeRecoveryCode(
      opts.account.id,
      hashOpaqueToken(opts.code.trim().toUpperCase()),
      now
    );
    if (!consumed) {
      await opts.store.appendAuditLog({
        actorStaffId: opts.account.id,
        action: 'ADMIN_PASSKEY_MIGRATION_DENIED',
        targetType: 'staff_account',
        targetId: opts.account.id,
        reason: 'INVALID_RECOVERY_CODE',
        ipHash: opts.ipHash,
      });
      return { ok: false, error: 'Invalid or already used recovery code.' };
    }
  } else {
    const verified = await verifyOtp({
      email: opts.account.email,
      purpose: 'PASSKEY_RECOVERY',
      otpCode: opts.code,
      store: opts.store,
      now,
    });
    if (!verified.ok) {
      await opts.store.appendAuditLog({
        actorStaffId: opts.account.id,
        action: 'ADMIN_PASSKEY_MIGRATION_DENIED',
        targetType: 'staff_account',
        targetId: opts.account.id,
        reason: verified.reason,
        ipHash: opts.ipHash,
      });
      return { ok: false, error: 'Invalid or expired verification code.' };
    }
  }

  // Ownership verified: transition session to ENROLLMENT_REQUIRED while preserving
  // old-domain credentials until 2 new passkeys for current RP ID are enrolled.
  await opts.store.updateSessionState(opts.session.id, 'ENROLLMENT_REQUIRED');
  await opts.store.appendAuditLog({
    actorStaffId: opts.account.id,
    action: 'ADMIN_PASSKEY_MIGRATION_VERIFIED',
    targetType: 'staff_session',
    targetId: opts.session.id,
    metadata: { method: opts.method, targetRpId: opts.config.webauthnRpId },
    ipHash: opts.ipHash,
  });

  return { ok: true };
}
