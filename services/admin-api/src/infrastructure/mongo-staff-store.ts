import crypto from 'node:crypto';
import { Binary, type Db } from 'mongodb';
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

function toUint8Array(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof Binary) {
    return new Uint8Array(value.buffer.buffer, value.buffer.byteOffset, value.buffer.byteLength);
  }
  if (Buffer.isBuffer(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  throw new Error('Invalid binary publicKey format in MongoDB.');
}

export class MongoStaffStore implements StaffStore {
  constructor(private readonly db: Db) {}

  async ensureIndexes(): Promise<void> {
    await Promise.all([
      this.db.collection('staff_accounts').createIndex({ email: 1 }, { unique: true }),
      this.db.collection('staff_identities').createIndex({ googleSub: 1 }, { unique: true }),
      this.db.collection('staff_identities').createIndex({ staffId: 1, provider: 1 }, { unique: true }),
      this.db.collection('staff_invitations').createIndex({ tokenHash: 1 }, { unique: true }),
      this.db.collection('staff_sessions').createIndex({ tokenHash: 1 }, { unique: true }),
      this.db.collection('staff_sessions').createIndex({ staffId: 1, revokedAt: 1, expiresAt: 1 }),
      this.db.collection('staff_webauthn_credentials').createIndex({ credentialId: 1 }, { unique: true }),
      this.db.collection('staff_webauthn_credentials').createIndex({ staffId: 1, revokedAt: 1 }),
      this.db.collection('staff_webauthn_challenges').createIndex({ staffId: 1, purpose: 1, createdAt: -1 }),
      this.db.collection('staff_recovery_codes').createIndex({ staffId: 1, codeHash: 1 }),
      this.db.collection('staff_email_otps').createIndex({ email: 1, purpose: 1, createdAt: -1 }),
      this.db.collection('staff_audit_logs').createIndex({ seq: 1 }, { unique: true }),
    ]);
  }

  async countActiveStaff(): Promise<number> {
    return this.db.collection('staff_accounts').countDocuments({ status: 'ACTIVE' });
  }

  async findAccountById(staffId: string): Promise<StaffAccount | null> {
    return this.db.collection<StaffAccount>('staff_accounts').findOne({ id: staffId });
  }

  async findAccountByEmail(email: string): Promise<StaffAccount | null> {
    return this.db
      .collection<StaffAccount>('staff_accounts')
      .findOne({ email: email.toLowerCase() });
  }

  async setStaffPasswordHash(
    staffId: string,
    passwordHash: string,
    now: Date
  ): Promise<void> {
    await this.db
      .collection<StaffAccount>('staff_accounts')
      .updateOne({ id: staffId }, { $set: { passwordHash, updatedAt: now } });
  }

  async setStaffDeliveryEmail(
    staffId: string,
    deliveryEmail: string,
    now: Date
  ): Promise<void> {
    await this.db
      .collection<StaffAccount>('staff_accounts')
      .updateOne(
        { id: staffId },
        { $set: { deliveryEmail: deliveryEmail.toLowerCase(), updatedAt: now } }
      );
  }

  async activateStaffAccount(staffId: string, now: Date): Promise<void> {
    await this.db
      .collection<StaffAccount>('staff_accounts')
      .updateOne({ id: staffId }, { $set: { status: 'ACTIVE', lastLoginAt: now, updatedAt: now } });
  }

  async findIdentityByGoogleSub(googleSub: string): Promise<StaffIdentity | null> {
    return this.db
      .collection<StaffIdentity>('staff_identities')
      .findOne({ provider: 'google', googleSub });
  }

  async findInvitationByTokenHash(tokenHash: string): Promise<StaffInvitation | null> {
    return this.db.collection<StaffInvitation>('staff_invitations').findOne({ tokenHash });
  }

  async findInvitationById(invitationId: string): Promise<StaffInvitation | null> {
    return this.db.collection<StaffInvitation>('staff_invitations').findOne({ id: invitationId });
  }

  async createInvitation(inv: StaffInvitation): Promise<void> {
    await this.db.collection<StaffInvitation>('staff_invitations').insertOne(inv);
  }

  async approveInvitation(invitationId: string, approvedBy: string): Promise<void> {
    await this.db
      .collection<StaffInvitation>('staff_invitations')
      .updateOne({ id: invitationId }, { $set: { approvedBy } });
  }

  async createStaffAccount(input: {
    id: string;
    email: string;
    displayName: string;
    primaryRole: string;
    status: StaffStatus;
  }): Promise<StaffAccount> {
    const now = new Date();
    const doc: StaffAccount = {
      ...input,
      email: input.email.toLowerCase(),
      lastLoginAt: null,
      createdAt: now,
      updatedAt: now,
    };
    await this.db.collection<StaffAccount>('staff_accounts').insertOne(doc);
    return doc;
  }

  async bindGoogleIdentity(input: {
    id: string;
    staffId: string;
    googleSub: string;
    verifiedEmail: string;
    hostedDomain?: string | null;
  }): Promise<StaffIdentity> {
    const doc: StaffIdentity = {
      id: input.id,
      staffId: input.staffId,
      provider: 'google',
      googleSub: input.googleSub,
      verifiedEmail: input.verifiedEmail.toLowerCase(),
      hostedDomain: input.hostedDomain ?? null,
      boundAt: new Date(),
    };
    await this.db.collection<StaffIdentity>('staff_identities').insertOne(doc);
    return doc;
  }

  async markInvitationUsed(invitationId: string, usedAt: Date): Promise<void> {
    await this.db
      .collection<StaffInvitation>('staff_invitations')
      .updateOne({ id: invitationId, usedAt: null }, { $set: { usedAt } });
  }

  async countActivePasskeys(staffId: string): Promise<number> {
    return this.db
      .collection('staff_webauthn_credentials')
      .countDocuments({ staffId, revokedAt: null });
  }

  async countActivePasskeysForRpId(staffId: string, rpId: string): Promise<number> {
    return this.db
      .collection('staff_webauthn_credentials')
      .countDocuments({ staffId, revokedAt: null, rpId });
  }

  async listActivePasskeys(staffId: string): Promise<StaffWebAuthnCredential[]> {
    const docs = await this.db
      .collection<StaffWebAuthnCredential>('staff_webauthn_credentials')
      .find({ staffId, revokedAt: null })
      .toArray();
    return docs.map((d) => ({ ...d, publicKey: toUint8Array(d.publicKey) }));
  }

  async listActivePasskeysForRpId(
    staffId: string,
    rpId: string
  ): Promise<StaffWebAuthnCredential[]> {
    const docs = await this.db
      .collection<StaffWebAuthnCredential>('staff_webauthn_credentials')
      .find({ staffId, revokedAt: null, rpId })
      .toArray();
    return docs.map((d) => ({ ...d, publicKey: toUint8Array(d.publicKey) }));
  }

  async findPasskeyByCredentialId(
    credentialId: string
  ): Promise<StaffWebAuthnCredential | null> {
    const doc = await this.db
      .collection<StaffWebAuthnCredential>('staff_webauthn_credentials')
      .findOne({ credentialId, revokedAt: null });
    return doc ? { ...doc, publicKey: toUint8Array(doc.publicKey) } : null;
  }

  async savePasskey(cred: StaffWebAuthnCredential): Promise<void> {
    await this.db.collection('staff_webauthn_credentials').insertOne({
      ...cred,
      publicKey: new Binary(Buffer.from(cred.publicKey)),
    });
  }

  async updatePasskeyCounter(
    credentialId: string,
    newCounter: number,
    lastUsedAt: Date
  ): Promise<void> {
    await this.db
      .collection<StaffWebAuthnCredential>('staff_webauthn_credentials')
      .updateOne({ credentialId }, { $set: { counter: newCounter, lastUsedAt } });
  }

  async revokePasskey(
    staffId: string,
    credentialId: string,
    revokedAt: Date
  ): Promise<boolean> {
    const res = await this.db
      .collection<StaffWebAuthnCredential>('staff_webauthn_credentials')
      .updateOne(
        { staffId, credentialId, revokedAt: null },
        { $set: { revokedAt } }
      );
    return res.modifiedCount > 0;
  }

  async revokePasskeysNotMatchingRpId(
    staffId: string,
    currentRpId: string,
    revokedAt: Date
  ): Promise<number> {
    const res = await this.db
      .collection<StaffWebAuthnCredential>('staff_webauthn_credentials')
      .updateMany(
        { staffId, revokedAt: null, rpId: { $ne: currentRpId } },
        { $set: { revokedAt } }
      );
    return res.modifiedCount;
  }

  async updateSessionState(sessionId: string, state: StaffSessionState): Promise<void> {
    await this.db
      .collection<StaffSessionRecord>('staff_sessions')
      .updateOne({ id: sessionId }, { $set: { state } });
  }

  async saveWebAuthnChallenge(record: WebAuthnChallengeRecord): Promise<void> {
    await this.db.collection<WebAuthnChallengeRecord>('staff_webauthn_challenges').insertOne(record);
  }

  async consumeLatestWebAuthnChallenge(
    staffId: string,
    purpose: WebAuthnChallengePurpose,
    now: Date
  ): Promise<WebAuthnChallengeRecord | null> {
    const doc = await this.db
      .collection<WebAuthnChallengeRecord>('staff_webauthn_challenges')
      .findOneAndUpdate(
        {
          staffId,
          purpose,
          usedAt: null,
          expiresAt: { $gt: now },
        },
        { $set: { usedAt: now } },
        { sort: { createdAt: -1 }, returnDocument: 'after' }
      );
    return doc ?? null;
  }

  async createSession(session: StaffSessionRecord): Promise<void> {
    await this.db.collection<StaffSessionRecord>('staff_sessions').insertOne(session);
  }

  async findSessionByTokenHash(tokenHash: string): Promise<StaffSessionRecord | null> {
    return this.db.collection<StaffSessionRecord>('staff_sessions').findOne({ tokenHash });
  }

  async listActiveSessions(staffId: string, now: Date): Promise<StaffSessionRecord[]> {
    return this.db
      .collection<StaffSessionRecord>('staff_sessions')
      .find({
        staffId,
        state: 'ACTIVE',
        revokedAt: null,
        expiresAt: { $gt: now },
        idleExpiresAt: { $gt: now },
      })
      .sort({ createdAt: 1 })
      .toArray();
  }

  async touchSessionActivity(sessionId: string, newIdleExpiresAt: Date): Promise<void> {
    await this.db
      .collection<StaffSessionRecord>('staff_sessions')
      .updateOne({ id: sessionId }, { $set: { idleExpiresAt: newIdleExpiresAt } });
  }

  async grantSessionStepUp(sessionId: string, stepUpUntil: Date): Promise<void> {
    await this.db
      .collection<StaffSessionRecord>('staff_sessions')
      .updateOne({ id: sessionId }, { $set: { stepUpUntil } });
  }

  async revokeSession(sessionId: string, revokedAt: Date): Promise<void> {
    await this.db
      .collection<StaffSessionRecord>('staff_sessions')
      .updateOne({ id: sessionId }, { $set: { state: 'REVOKED', revokedAt } });
  }

  async revokeAllSessions(
    staffId: string,
    revokedAt: Date,
    exceptSessionId?: string
  ): Promise<void> {
    await this.db.collection<StaffSessionRecord>('staff_sessions').updateMany(
      {
        staffId,
        revokedAt: null,
        ...(exceptSessionId ? { id: { $ne: exceptSessionId } } : {}),
      },
      { $set: { state: 'REVOKED', revokedAt } }
    );
  }

  async getBootstrapState(): Promise<StaffBootstrapState | null> {
    return this.db.collection<StaffBootstrapState>('staff_bootstrap_state').findOne({ id: 1 });
  }

  async initBootstrap(input: {
    tokenHash: string;
    email: string;
    expiresAt: Date;
    now: Date;
  }): Promise<void> {
    await this.db.collection<StaffBootstrapState>('staff_bootstrap_state').updateOne(
      { id: 1 },
      {
        $set: {
          id: 1,
          tokenHash: input.tokenHash,
          email: input.email.toLowerCase(),
          expiresAt: input.expiresAt,
          completedAt: null,
          disabled: false,
          createdAt: input.now,
        },
      },
      { upsert: true }
    );
  }

  async completeBootstrap(now: Date): Promise<void> {
    await this.db.collection<StaffBootstrapState>('staff_bootstrap_state').updateOne(
      { id: 1 },
      {
        $set: {
          id: 1,
          completedAt: now,
          disabled: true,
        },
      },
      { upsert: true }
    );
  }

  async replaceRecoveryCodes(
    staffId: string,
    codeHashes: string[],
    now: Date
  ): Promise<void> {
    const col = this.db.collection<StaffRecoveryCode>('staff_recovery_codes');
    await col.deleteMany({ staffId });
    if (codeHashes.length > 0) {
      await col.insertMany(
        codeHashes.map((codeHash) => ({
          id: crypto.randomUUID(),
          staffId,
          codeHash,
          usedAt: null,
          createdAt: now,
        }))
      );
    }
  }

  async consumeRecoveryCode(
    staffId: string,
    codeHash: string,
    now: Date
  ): Promise<boolean> {
    const res = await this.db
      .collection<StaffRecoveryCode>('staff_recovery_codes')
      .findOneAndUpdate(
        { staffId, codeHash, usedAt: null },
        { $set: { usedAt: now } }
      );
    return Boolean(res);
  }

  async createEmailOtp(record: StaffEmailOtpRecord): Promise<void> {
    await this.db.collection<StaffEmailOtpRecord>('staff_email_otps').insertOne(record);
  }

  async findLatestEmailOtp(
    email: string,
    purpose: AdminOtpPurpose
  ): Promise<StaffEmailOtpRecord | null> {
    return this.db
      .collection<StaffEmailOtpRecord>('staff_email_otps')
      .findOne(
        { email: email.toLowerCase(), purpose, usedAt: null },
        { sort: { createdAt: -1 } }
      );
  }

  async incrementEmailOtpAttempts(otpId: string): Promise<void> {
    await this.db
      .collection<StaffEmailOtpRecord>('staff_email_otps')
      .updateOne({ id: otpId }, { $inc: { attempts: 1 } });
  }

  async markEmailOtpUsed(otpId: string, usedAt: Date): Promise<void> {
    await this.db
      .collection<StaffEmailOtpRecord>('staff_email_otps')
      .updateOne({ id: otpId }, { $set: { usedAt } });
  }

  async getBreakGlassConfig(): Promise<StaffBreakGlassConfig | null> {
    return this.db
      .collection<StaffBreakGlassConfig>('staff_break_glass')
      .findOne({}, { sort: { createdAt: -1 } });
  }

  async saveBreakGlassConfig(cfg: StaffBreakGlassConfig): Promise<void> {
    await this.db.collection<StaffBreakGlassConfig>('staff_break_glass').insertOne(cfg);
  }

  async activateBreakGlassRecord(
    id: string,
    incidentId: string,
    now: Date,
    expiresAt: Date
  ): Promise<void> {
    await this.db
      .collection<StaffBreakGlassConfig>('staff_break_glass')
      .updateOne(
        { id },
        {
          $set: {
            activatedAt: now,
            expiresAt,
            incidentId,
            deactivatedAt: null,
          },
        }
      );
  }

  async appendAuditLog(entry: StaffAuditEntryInput): Promise<StaffAuditLogRecord> {
    const last = await this.db
      .collection<StaffAuditLogRecord>('staff_audit_logs')
      .find()
      .sort({ seq: -1 })
      .limit(1)
      .toArray();

    const seq = last.length > 0 ? last[0].seq + 1 : 1;
    const prevHash = last.length > 0 ? last[0].entryHash : '0'.repeat(64);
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
    await this.db.collection<StaffAuditLogRecord>('staff_audit_logs').insertOne(record);
    return record;
  }
}
