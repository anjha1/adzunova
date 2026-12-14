import crypto from 'node:crypto';
import type {
  AdminOtpPurpose,
  StaffAccount,
  StaffAuditEntryInput,
  StaffAuditLogRecord,
  StaffBootstrapState,
  StaffBreakGlassConfig,
  StaffEmailOtpRecord,
  StaffIdentity,
  StaffInvitation,
  StaffRecoveryCode,
  StaffSessionRecord,
  StaffSessionState,
  StaffStatus,
  StaffStore,
  StaffWebAuthnCredential,
  WebAuthnChallengePurpose,
  WebAuthnChallengeRecord,
} from '../domain/staff-store';

export class MemoryStaffStore implements StaffStore {
  public accounts = new Map<string, StaffAccount>();
  public identities = new Map<string, StaffIdentity>();
  public invitations = new Map<string, StaffInvitation>();
  public passkeys = new Map<string, StaffWebAuthnCredential>();
  public challenges: WebAuthnChallengeRecord[] = [];
  public sessions = new Map<string, StaffSessionRecord>();
  public passkeyCounts = new Map<string, number>();
  public bootstrapState: StaffBootstrapState | null = null;
  public recoveryCodes: StaffRecoveryCode[] = [];
  public emailOtps: StaffEmailOtpRecord[] = [];
  public breakGlass: StaffBreakGlassConfig | null = null;
  public auditLogs: StaffAuditLogRecord[] = [];

  async countActiveStaff(): Promise<number> {
    let count = 0;
    for (const account of this.accounts.values()) {
      if (account.status === 'ACTIVE') count += 1;
    }
    return count;
  }

  async findAccountById(staffId: string): Promise<StaffAccount | null> {
    return this.accounts.get(staffId) ?? null;
  }

  async findAccountByEmail(email: string): Promise<StaffAccount | null> {
    const target = email.toLowerCase();
    for (const account of this.accounts.values()) {
      if (account.email.toLowerCase() === target) return account;
    }
    return null;
  }

  async setStaffPasswordHash(
    staffId: string,
    passwordHash: string,
    now: Date
  ): Promise<void> {
    const account = this.accounts.get(staffId);
    if (account) {
      account.passwordHash = passwordHash;
      account.updatedAt = now;
    }
  }

  async setStaffDeliveryEmail(
    staffId: string,
    deliveryEmail: string,
    now: Date
  ): Promise<void> {
    const account = this.accounts.get(staffId);
    if (account) {
      account.deliveryEmail = deliveryEmail.toLowerCase();
      account.updatedAt = now;
    }
  }

  async activateStaffAccount(staffId: string, now: Date): Promise<void> {
    const account = this.accounts.get(staffId);
    if (account) {
      account.status = 'ACTIVE';
      account.lastLoginAt = now;
      account.updatedAt = now;
    }
  }

  async findIdentityByGoogleSub(googleSub: string): Promise<StaffIdentity | null> {
    for (const identity of this.identities.values()) {
      if (identity.provider === 'google' && identity.googleSub === googleSub) {
        return identity;
      }
    }
    return null;
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<StaffInvitation | null> {
    for (const inv of this.invitations.values()) {
      if (inv.tokenHash === tokenHash) return inv;
    }
    return null;
  }

  async findInvitationById(invitationId: string): Promise<StaffInvitation | null> {
    return this.invitations.get(invitationId) ?? null;
  }

  async createInvitation(inv: StaffInvitation): Promise<void> {
    this.invitations.set(inv.id, inv);
  }

  async approveInvitation(invitationId: string, approvedBy: string): Promise<void> {
    const inv = this.invitations.get(invitationId);
    if (inv) {
      inv.approvedBy = approvedBy;
    }
  }

  async createStaffAccount(input: {
    id: string;
    email: string;
    displayName: string;
    primaryRole: string;
    status: StaffStatus;
  }): Promise<StaffAccount> {
    const now = new Date();
    const record: StaffAccount = {
      ...input,
      email: input.email.toLowerCase(),
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    };
    this.accounts.set(record.id, record);
    return record;
  }

  async bindGoogleIdentity(input: {
    id: string;
    staffId: string;
    googleSub: string;
    verifiedEmail: string;
    hostedDomain?: string | null;
  }): Promise<StaffIdentity> {
    const existing = await this.findIdentityByGoogleSub(input.googleSub);
    if (existing) {
      throw new Error('Google sub is already bound to a staff account.');
    }
    const record: StaffIdentity = {
      id: input.id,
      staffId: input.staffId,
      provider: 'google',
      googleSub: input.googleSub,
      verifiedEmail: input.verifiedEmail.toLowerCase(),
      hostedDomain: input.hostedDomain ?? null,
      boundAt: new Date(),
    };
    this.identities.set(record.id, record);
    return record;
  }

  async markInvitationUsed(invitationId: string, usedAt: Date): Promise<void> {
    const inv = this.invitations.get(invitationId);
    if (inv) {
      inv.usedAt = usedAt;
    }
  }

  async countActivePasskeys(staffId: string): Promise<number> {
    const activeList = await this.listActivePasskeys(staffId);
    if (activeList.length > 0) return activeList.length;
    return this.passkeyCounts.get(staffId) ?? 0;
  }

  async countActivePasskeysForRpId(staffId: string, rpId: string): Promise<number> {
    const list = await this.listActivePasskeysForRpId(staffId, rpId);
    if (list.length > 0) return list.length;
    // Support test fixtures that only set passkeyCounts map without rpId
    if (this.passkeys.size === 0) return this.passkeyCounts.get(staffId) ?? 0;
    return 0;
  }

  async listActivePasskeys(staffId: string): Promise<StaffWebAuthnCredential[]> {
    const result: StaffWebAuthnCredential[] = [];
    for (const cred of this.passkeys.values()) {
      if (cred.staffId === staffId && !cred.revokedAt) {
        result.push(cred);
      }
    }
    return result;
  }

  async listActivePasskeysForRpId(
    staffId: string,
    rpId: string
  ): Promise<StaffWebAuthnCredential[]> {
    const result: StaffWebAuthnCredential[] = [];
    for (const cred of this.passkeys.values()) {
      if (cred.staffId === staffId && !cred.revokedAt && cred.rpId === rpId) {
        result.push(cred);
      }
    }
    return result;
  }

  async findPasskeyByCredentialId(
    credentialId: string
  ): Promise<StaffWebAuthnCredential | null> {
    for (const cred of this.passkeys.values()) {
      if (cred.credentialId === credentialId && !cred.revokedAt) {
        return cred;
      }
    }
    return null;
  }

  async savePasskey(cred: StaffWebAuthnCredential): Promise<void> {
    this.passkeys.set(cred.id, cred);
  }

  async updatePasskeyCounter(
    credentialId: string,
    newCounter: number,
    lastUsedAt: Date
  ): Promise<void> {
    for (const cred of this.passkeys.values()) {
      if (cred.credentialId === credentialId) {
        cred.counter = newCounter;
        cred.lastUsedAt = lastUsedAt;
      }
    }
  }

  async revokePasskey(
    staffId: string,
    credentialId: string,
    revokedAt: Date
  ): Promise<boolean> {
    for (const cred of this.passkeys.values()) {
      if (cred.staffId === staffId && cred.credentialId === credentialId && !cred.revokedAt) {
        cred.revokedAt = revokedAt;
        return true;
      }
    }
    return false;
  }

  async revokePasskeysNotMatchingRpId(
    staffId: string,
    currentRpId: string,
    revokedAt: Date
  ): Promise<number> {
    let count = 0;
    for (const cred of this.passkeys.values()) {
      if (cred.staffId === staffId && !cred.revokedAt && cred.rpId !== currentRpId) {
        cred.revokedAt = revokedAt;
        count += 1;
      }
    }
    return count;
  }

  async updateSessionState(sessionId: string, state: StaffSessionState): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (s) s.state = state;
  }

  async saveWebAuthnChallenge(record: WebAuthnChallengeRecord): Promise<void> {
    this.challenges.push(record);
  }

  async consumeLatestWebAuthnChallenge(
    staffId: string,
    purpose: WebAuthnChallengePurpose,
    now: Date
  ): Promise<WebAuthnChallengeRecord | null> {
    for (let i = this.challenges.length - 1; i >= 0; i--) {
      const ch = this.challenges[i];
      if (
        ch.staffId === staffId &&
        ch.purpose === purpose &&
        !ch.usedAt &&
        ch.expiresAt.getTime() > now.getTime()
      ) {
        ch.usedAt = now;
        return ch;
      }
    }
    return null;
  }

  async createSession(session: StaffSessionRecord): Promise<void> {
    this.sessions.set(session.id, session);
  }

  async findSessionByTokenHash(tokenHash: string): Promise<StaffSessionRecord | null> {
    for (const session of this.sessions.values()) {
      if (session.tokenHash === tokenHash) return session;
    }
    return null;
  }

  async listActiveSessions(staffId: string, now: Date): Promise<StaffSessionRecord[]> {
    const active: StaffSessionRecord[] = [];
    for (const session of this.sessions.values()) {
      if (
        session.staffId === staffId &&
        session.state === 'ACTIVE' &&
        !session.revokedAt &&
        session.expiresAt.getTime() > now.getTime() &&
        session.idleExpiresAt.getTime() > now.getTime()
      ) {
        active.push(session);
      }
    }
    active.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    return active;
  }

  async touchSessionActivity(sessionId: string, newIdleExpiresAt: Date): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (s) {
      s.idleExpiresAt = newIdleExpiresAt;
    }
  }

  async grantSessionStepUp(sessionId: string, stepUpUntil: Date): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (s) {
      s.stepUpUntil = stepUpUntil;
    }
  }

  async revokeSession(sessionId: string, revokedAt: Date): Promise<void> {
    const s = this.sessions.get(sessionId);
    if (s) {
      s.state = 'REVOKED';
      s.revokedAt = revokedAt;
    }
  }

  async revokeAllSessions(
    staffId: string,
    revokedAt: Date,
    exceptSessionId?: string
  ): Promise<void> {
    for (const s of this.sessions.values()) {
      if (s.staffId === staffId && s.id !== exceptSessionId && !s.revokedAt) {
        s.state = 'REVOKED';
        s.revokedAt = revokedAt;
      }
    }
  }

  async getBootstrapState(): Promise<StaffBootstrapState | null> {
    return this.bootstrapState;
  }

  async initBootstrap(input: {
    tokenHash: string;
    email: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    this.bootstrapState = {
      id: 1,
      tokenHash: input.tokenHash,
      email: input.email.toLowerCase(),
      expiresAt: input.expiresAt,
      completedAt: null,
      disabled: false,
      createdAt: input.now,
    };
  }

  async completeBootstrap(now: Date): Promise<void> {
    if (this.bootstrapState) {
      this.bootstrapState.completedAt = now;
      this.bootstrapState.disabled = true;
    } else {
      this.bootstrapState = {
        id: 1,
        tokenHash: null,
        email: null,
        expiresAt: null,
        completedAt: now,
        disabled: true,
        createdAt: now,
      };
    }
  }

  async replaceRecoveryCodes(
    staffId: string,
    codeHashes: string[],
    now: Date
  ): Promise<void> {
    this.recoveryCodes = this.recoveryCodes.filter((c) => c.staffId !== staffId);
    for (const codeHash of codeHashes) {
      this.recoveryCodes.push({
        id: crypto.randomUUID(),
        staffId,
        codeHash,
        usedAt: null,
        createdAt: now,
      });
    }
  }

  async consumeRecoveryCode(
    staffId: string,
    codeHash: string,
    now: Date
  ): Promise<boolean> {
    const found = this.recoveryCodes.find(
      (c) => c.staffId === staffId && c.codeHash === codeHash && !c.usedAt
    );
    if (!found) return false;
    found.usedAt = now;
    return true;
  }

  async createEmailOtp(record: StaffEmailOtpRecord): Promise<void> {
    this.emailOtps.push(record);
  }

  async findLatestEmailOtp(
    email: string,
    purpose: AdminOtpPurpose
  ): Promise<StaffEmailOtpRecord | null> {
    const target = email.toLowerCase();
    for (let i = this.emailOtps.length - 1; i >= 0; i--) {
      const otp = this.emailOtps[i];
      if (otp.email.toLowerCase() === target && otp.purpose === purpose && !otp.usedAt) {
        return otp;
      }
    }
    return null;
  }

  async incrementEmailOtpAttempts(otpId: string): Promise<void> {
    const otp = this.emailOtps.find((o) => o.id === otpId);
    if (otp) otp.attempts += 1;
  }

  async markEmailOtpUsed(otpId: string, usedAt: Date): Promise<void> {
    const otp = this.emailOtps.find((o) => o.id === otpId);
    if (otp) otp.usedAt = usedAt;
  }

  async getBreakGlassConfig(): Promise<StaffBreakGlassConfig | null> {
    return this.breakGlass;
  }

  async saveBreakGlassConfig(cfg: StaffBreakGlassConfig): Promise<void> {
    this.breakGlass = cfg;
  }

  async activateBreakGlassRecord(
    _id: string,
    incidentId: string,
    now: Date,
    expiresAt: Date
  ): Promise<void> {
    if (this.breakGlass) {
      this.breakGlass.activatedAt = now;
      this.breakGlass.expiresAt = expiresAt;
      this.breakGlass.incidentId = incidentId;
      this.breakGlass.deactivatedAt = null;
    }
  }

  async appendAuditLog(entry: StaffAuditEntryInput): Promise<StaffAuditLogRecord> {
    const seq = this.auditLogs.length + 1;
    const prevHash =
      this.auditLogs.length > 0
        ? this.auditLogs[this.auditLogs.length - 1].entryHash
        : '0'.repeat(64);
    const createdAt = new Date();
    const id = crypto.randomUUID();
    const payload = JSON.stringify({
      seq,
      id,
      actorStaffId: entry.actorStaffId ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      reason: entry.reason ?? null,
      metadata: entry.metadata ?? {},
      prevHash,
      createdAt: createdAt.toISOString(),
    });
    const entryHash = crypto.createHash('sha256').update(payload).digest('hex');

    const record: StaffAuditLogRecord = {
      ...entry,
      id,
      seq,
      prevHash,
      entryHash,
      createdAt,
    };
    this.auditLogs.push(record);
    return record;
  }
}
