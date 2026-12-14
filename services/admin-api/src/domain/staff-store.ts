export type StaffStatus = 'PENDING_ENROLLMENT' | 'ACTIVE' | 'SUSPENDED';
export type StaffSessionState =
  | 'ENROLLMENT_REQUIRED'
  | 'RECOVERY_REQUIRED'
  | 'MFA_PENDING'
  | 'ACTIVE'
  | 'REVOKED';
export type WebAuthnChallengePurpose = 'registration' | 'authentication' | 'step_up';
export type AdminOtpPurpose = 'LOGIN_OTP' | 'PASSWORD_RESET' | 'PASSKEY_RECOVERY';

export interface StaffAccount {
  id: string;
  email: string;
  deliveryEmail?: string | null;
  displayName: string;
  primaryRole: string;
  status: StaffStatus;
  passwordHash?: string | null;
  lastLoginAt?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface StaffEmailOtpRecord {
  id: string;
  staffId: string;
  email: string;
  purpose: AdminOtpPurpose;
  codeHash: string;
  attempts: number;
  expiresAt: Date;
  usedAt?: Date | null;
  createdAt: Date;
}

export interface StaffIdentity {
  id: string;
  staffId: string;
  provider: 'google';
  googleSub: string;
  verifiedEmail: string;
  hostedDomain?: string | null;
  boundAt: Date;
}

export interface StaffInvitation {
  id: string;
  email: string;
  role: string;
  tokenHash: string;
  invitedBy?: string | null;
  approvedBy?: string | null;
  requiresDualApproval?: boolean;
  expiresAt: Date;
  usedAt?: Date | null;
  createdAt: Date;
}

export interface StaffBootstrapState {
  id: 1;
  tokenHash: string | null;
  email: string | null;
  expiresAt: Date | null;
  completedAt: Date | null;
  disabled: boolean;
  createdAt: Date;
}

export interface StaffRecoveryCode {
  id: string;
  staffId: string;
  codeHash: string;
  usedAt?: Date | null;
  createdAt: Date;
}

export interface StaffBreakGlassConfig {
  id: string;
  custodianAHash: string;
  custodianBHash: string;
  activatedAt?: Date | null;
  expiresAt?: Date | null;
  incidentId?: string | null;
  deactivatedAt?: Date | null;
  createdAt: Date;
}

export interface StaffWebAuthnCredential {
  id: string;
  staffId: string;
  credentialId: string;
  publicKey: Uint8Array;
  counter: number;
  transports: string[];
  deviceType: 'singleDevice' | 'multiDevice';
  backedUp: boolean;
  isHardwareKey: boolean;
  label: string;
  rpId?: string | null;
  origin?: string | null;
  revokedAt?: Date | null;
  lastUsedAt?: Date | null;
  createdAt: Date;
}

export interface WebAuthnChallengeRecord {
  id: string;
  staffId: string;
  purpose: WebAuthnChallengePurpose;
  challenge: string;
  expiresAt: Date;
  usedAt?: Date | null;
  createdAt: Date;
}

export interface StaffSessionRecord {
  id: string;
  staffId: string;
  tokenHash: string;
  state: StaffSessionState;
  mfaVerifiedAt?: Date | null;
  stepUpUntil?: Date | null;
  ipHash: string;
  country?: string | null;
  userAgent?: string | null;
  idleExpiresAt: Date;
  expiresAt: Date;
  revokedAt?: Date | null;
  createdAt: Date;
}

export interface StaffAuditEntryInput {
  actorStaffId?: string | null;
  action: string;
  targetType: string;
  targetId: string;
  reason?: string | null;
  ipHash?: string | null;
  requestId?: string | null;
  metadata?: Record<string, unknown>;
}

export interface StaffAuditLogRecord extends StaffAuditEntryInput {
  id: string;
  seq: number;
  prevHash: string;
  entryHash: string;
  createdAt: Date;
}

export interface StaffStore {
  countActiveStaff(): Promise<number>;
  findAccountById(staffId: string): Promise<StaffAccount | null>;
  findAccountByEmail(email: string): Promise<StaffAccount | null>;
  setStaffPasswordHash(staffId: string, passwordHash: string, now: Date): Promise<void>;
  setStaffDeliveryEmail(staffId: string, deliveryEmail: string, now: Date): Promise<void>;
  activateStaffAccount(staffId: string, now: Date): Promise<void>;
  findIdentityByGoogleSub(googleSub: string): Promise<StaffIdentity | null>;
  findInvitationByTokenHash(tokenHash: string): Promise<StaffInvitation | null>;
  findInvitationById(invitationId: string): Promise<StaffInvitation | null>;
  createInvitation(inv: StaffInvitation): Promise<void>;
  approveInvitation(invitationId: string, approvedBy: string): Promise<void>;
  createStaffAccount(input: {
    id: string;
    email: string;
    displayName: string;
    primaryRole: string;
    status: StaffStatus;
  }): Promise<StaffAccount>;
  bindGoogleIdentity(input: {
    id: string;
    staffId: string;
    googleSub: string;
    verifiedEmail: string;
    hostedDomain?: string | null;
  }): Promise<StaffIdentity>;
  markInvitationUsed(invitationId: string, usedAt: Date): Promise<void>;

  countActivePasskeys(staffId: string): Promise<number>;
  countActivePasskeysForRpId(staffId: string, rpId: string): Promise<number>;
  listActivePasskeys(staffId: string): Promise<StaffWebAuthnCredential[]>;
  listActivePasskeysForRpId(staffId: string, rpId: string): Promise<StaffWebAuthnCredential[]>;
  findPasskeyByCredentialId(credentialId: string): Promise<StaffWebAuthnCredential | null>;
  savePasskey(cred: StaffWebAuthnCredential): Promise<void>;
  updatePasskeyCounter(credentialId: string, newCounter: number, lastUsedAt: Date): Promise<void>;
  revokePasskey(staffId: string, credentialId: string, revokedAt: Date): Promise<boolean>;
  revokePasskeysNotMatchingRpId(staffId: string, currentRpId: string, revokedAt: Date): Promise<number>;
  updateSessionState(sessionId: string, state: StaffSessionState): Promise<void>;

  saveWebAuthnChallenge(record: WebAuthnChallengeRecord): Promise<void>;
  consumeLatestWebAuthnChallenge(
    staffId: string,
    purpose: WebAuthnChallengePurpose,
    now: Date
  ): Promise<WebAuthnChallengeRecord | null>;

  createSession(session: StaffSessionRecord): Promise<void>;
  findSessionByTokenHash(tokenHash: string): Promise<StaffSessionRecord | null>;
  listActiveSessions(staffId: string, now: Date): Promise<StaffSessionRecord[]>;
  touchSessionActivity(sessionId: string, newIdleExpiresAt: Date): Promise<void>;
  grantSessionStepUp(sessionId: string, stepUpUntil: Date): Promise<void>;
  revokeSession(sessionId: string, revokedAt: Date): Promise<void>;
  revokeAllSessions(staffId: string, revokedAt: Date, exceptSessionId?: string): Promise<void>;

  getBootstrapState(): Promise<StaffBootstrapState | null>;
  initBootstrap(input: {
    tokenHash: string;
    email: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void>;
  completeBootstrap(now: Date): Promise<void>;

  replaceRecoveryCodes(staffId: string, codeHashes: string[], now: Date): Promise<void>;
  consumeRecoveryCode(staffId: string, codeHash: string, now: Date): Promise<boolean>;

  createEmailOtp(record: StaffEmailOtpRecord): Promise<void>;
  findLatestEmailOtp(email: string, purpose: AdminOtpPurpose): Promise<StaffEmailOtpRecord | null>;
  incrementEmailOtpAttempts(otpId: string): Promise<void>;
  markEmailOtpUsed(otpId: string, usedAt: Date): Promise<void>;

  getBreakGlassConfig(): Promise<StaffBreakGlassConfig | null>;
  saveBreakGlassConfig(cfg: StaffBreakGlassConfig): Promise<void>;
  activateBreakGlassRecord(id: string, incidentId: string, now: Date, expiresAt: Date): Promise<void>;

  appendAuditLog(entry: StaffAuditEntryInput): Promise<StaffAuditLogRecord>;
}
