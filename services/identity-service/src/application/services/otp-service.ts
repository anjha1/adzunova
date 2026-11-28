import crypto from 'crypto';
import { ObjectId } from 'mongodb';
import { prisma } from '../../infrastructure/persistence/prisma-client';
import { getDatabase, getDatabaseStatus } from '../../infrastructure/persistence/database';
import { emailService } from '../../infrastructure/email/email-service';
import { hashToken } from '../../infrastructure/security/crypto';

interface IEphemeralOtp {
  codeHash: string;
  expiresAt: Date;
  attempts: number;
  userId: string;
  targetEmail: string;
  workspaceId?: string | null;
  websiteHostname?: string | null;
  purpose: string;
  createdAt: Date;
}

export class OtpService {
  // Resilient in-memory store for fallback when database is operating in memory / disconnected
  private ephemeralOtps = new Map<string, IEphemeralOtp>();

  private toValidObjectId(id: string): string {
    if (/^[0-9a-fA-F]{24}$/.test(id)) {
      return id;
    }
    return crypto.createHash('md5').update(id).digest('hex').slice(0, 24);
  }

  async invalidateOutstandingOtps(
    userId: string,
    purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET' | 'TWO_FACTOR_AUTH' | 'LOGIN_CONFIRMATION' = 'EMAIL_VERIFICATION'
  ): Promise<void> {
    const cleanUserId = this.toValidObjectId(userId);
    const existing = this.ephemeralOtps.get(`${cleanUserId}_${purpose}`);
    if (existing) {
      this.ephemeralOtps.delete(`${existing.targetEmail}_${purpose}`);
      this.ephemeralOtps.delete(`${cleanUserId}_${purpose}`);
    }
    try {
      await prisma.otp.updateMany({
        where: { userId: cleanUserId, purpose, usedAt: null },
        data: { usedAt: new Date() },
      });
    } catch {
      // Prisma fallback bypassed
    }
  }

  /**
   * Generate and issue a 6-digit numeric OTP
   */
  async generateAndSendOtp(
    userId: string,
    targetEmail: string,
    purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET' | 'TWO_FACTOR_AUTH' | 'LOGIN_CONFIRMATION' = 'EMAIL_VERIFICATION',
    opts?: {
      workspaceId?: string | null;
      websiteHostname?: string | null;
      requireConfiguredProvider?: boolean;
      testMailAdapter?: (msg: {
        toEmail: string;
        subject: string;
        otpCode: string;
        purpose: string;
      }) => Promise<boolean>;
    }
  ): Promise<{ success: boolean; message: string }> {
    const normalizedEmail = targetEmail.trim().toLowerCase();
    const cleanUserId = this.toValidObjectId(userId);
    const expiryMinutes = parseInt(process.env.OTP_EXPIRY_MINUTES || '5', 10);
    const cooldownSeconds = parseInt(process.env.OTP_RESEND_COOLDOWN_SECONDS || '60', 10);
    const maxAttempts = parseInt(process.env.OTP_MAX_ATTEMPTS || '5', 10);

    // 1. Rate limiting check (cooldown & max requests)
    const cooldownAgo = new Date(Date.now() - cooldownSeconds * 1000);
    let usingMongo = false;
    try {
      const db = await getDatabase();
      if (getDatabaseStatus().type === 'mongo') {
        usingMongo = true;
        const recentOtp = await db.collection<any>('otps').findOne({
          userId: cleanUserId,
          purpose,
          createdAt: { $gte: cooldownAgo },
        });
        if (recentOtp) {
          throw new Error('USER_COOLDOWN_ACTIVE');
        }
        const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
        const recentOtps = await db
          .collection<any>('otps')
          .find({
            userId: cleanUserId,
            purpose,
            createdAt: { $gte: tenMinutesAgo },
          })
          .toArray();
        if (recentOtps.length >= maxAttempts) {
          throw new Error('USER_RATE_LIMIT_EXCEEDED');
        }
      }
    } catch (countErr: any) {
      if (countErr.message === 'USER_COOLDOWN_ACTIVE') {
        throw new Error(`Please wait ${cooldownSeconds} seconds before requesting a new code.`);
      }
      if (countErr.message === 'USER_RATE_LIMIT_EXCEEDED') {
        throw new Error('Too many verification requests. Please wait a few minutes before trying again.');
      }
    }

    if (!usingMongo) {
      const existingEphemeral = this.ephemeralOtps.get(`${normalizedEmail}_${purpose}`);
      if (existingEphemeral && existingEphemeral.createdAt >= cooldownAgo) {
        throw new Error(`Please wait ${cooldownSeconds} seconds before requesting a new code.`);
      }
    }

    // 2. Invalidate any previous unused OTPs for this user & purpose before issuing a new one
    if (usingMongo) {
      const db = await getDatabase();
      await db.collection<any>('otps').updateMany(
        { userId: cleanUserId, purpose, usedAt: null },
        { $set: { usedAt: new Date() } }
      );
    }

    // 3. Generate secure 6-digit code
    const randomInt = crypto.randomInt(100000, 1000000);
    const codeStr = randomInt.toString();
    const codeHash = hashToken(codeStr);
    const expiresAt = new Date(Date.now() + expiryMinutes * 60 * 1000);
    const now = new Date();

    // 4. Store in MongoDB otps collection (or ephemeral fallback when Mongo unavailable)
    let createdMongoId: any = null;
    if (usingMongo) {
      const db = await getDatabase();
      const inserted = await db.collection<any>('otps').insertOne({
        userId: cleanUserId,
        targetEmail: normalizedEmail,
        workspaceId: opts?.workspaceId ?? null,
        websiteHostname: opts?.websiteHostname ?? null,
        codeHash,
        purpose,
        expiresAt,
        attempts: 0,
        usedAt: null,
        createdAt: now,
      });
      createdMongoId = inserted.insertedId;
    } else {
      const otpRecord: IEphemeralOtp = {
        codeHash,
        expiresAt,
        attempts: 0,
        userId: cleanUserId,
        targetEmail: normalizedEmail,
        workspaceId: opts?.workspaceId ?? null,
        websiteHostname: opts?.websiteHostname ?? null,
        purpose,
        createdAt: now,
      };
      this.ephemeralOtps.set(`${normalizedEmail}_${purpose}`, otpRecord);
      this.ephemeralOtps.set(`${cleanUserId}_${purpose}`, otpRecord);
    }

    // 6. Send email via Brevo API / SMTP (never log OTP code)
    const sent = await emailService.sendOtpEmail(normalizedEmail, codeStr, purpose, {
      requireConfiguredProvider: opts?.requireConfiguredProvider,
      testMailAdapter: opts?.testMailAdapter,
    });
    if (!sent) {
      this.ephemeralOtps.delete(`${normalizedEmail}_${purpose}`);
      this.ephemeralOtps.delete(`${cleanUserId}_${purpose}`);
      if (usingMongo && createdMongoId) {
        const db = await getDatabase();
        await db.collection<any>('otps').updateOne(
          { _id: createdMongoId },
          { $set: { usedAt: new Date() } }
        );
      }
      throw new Error('Email provider unavailable. Unable to send verification code.');
    }

    return {
      success: true,
      message: 'Verification code sent successfully.',
    };
  }

  /**
   * Verify an entered 6-digit OTP
   */
  async verifyOtp(
    userId: string,
    code: string,
    purpose: 'EMAIL_VERIFICATION' | 'PASSWORD_RESET' | 'TWO_FACTOR_AUTH' | 'LOGIN_CONFIRMATION' = 'EMAIL_VERIFICATION',
    expectedBinding?: {
      targetEmail?: string;
      workspaceId?: string | null;
      websiteHostname?: string | null;
    }
  ): Promise<boolean> {
    const cleanCode = code.trim();
    if (cleanCode.length !== 6 || !/^\d{6}$/.test(cleanCode)) {
      throw new Error('Invalid code format. Please provide a 6-digit numeric code.');
    }

    const cleanUserId = this.toValidObjectId(userId);
    const codeHash = hashToken(cleanCode);
    const now = new Date();
    const maxAttempts = parseInt(process.env.OTP_MAX_ATTEMPTS || '5', 10);

    // Try finding in MongoDB otps collection
    let otpRecord: {
      _id?: any;
      codeHash: string;
      attempts: number;
      expiresAt: Date;
      targetEmail?: string;
      workspaceId?: string | null;
      websiteHostname?: string | null;
    } | null = null;
    let usingMongo = false;

    try {
      const db = await getDatabase();
      if (getDatabaseStatus().type === 'mongo') {
        usingMongo = true;
        const docs = await db
          .collection<any>('otps')
          .find({
            userId: cleanUserId,
            purpose,
            usedAt: null,
            expiresAt: { $gt: now },
          })
          .toArray();
        docs.sort(
          (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
        otpRecord = docs[0] ?? null;
      }
    } catch {
      // Database unavailable, fallback to ephemeral
    }

    // Fallback to ephemeral in-memory store
    if (!usingMongo && !otpRecord) {
      const ephemeral = this.ephemeralOtps.get(`${cleanUserId}_${purpose}`);
      if (ephemeral && ephemeral.expiresAt > now) {
        otpRecord = ephemeral;
      }
    }

    if (!otpRecord) {
      throw new Error('Verification code has expired or was not requested. Please request a new code.');
    }

    if (
      expectedBinding?.targetEmail &&
      otpRecord.targetEmail &&
      otpRecord.targetEmail !== expectedBinding.targetEmail.trim().toLowerCase()
    ) {
      throw new Error('Verification challenge does not match the current registered email. Please request a new code.');
    }
    if (
      expectedBinding?.workspaceId &&
      otpRecord.workspaceId &&
      otpRecord.workspaceId !== expectedBinding.workspaceId
    ) {
      throw new Error('Verification challenge does not match the active workspace.');
    }
    if (
      expectedBinding?.websiteHostname &&
      otpRecord.websiteHostname &&
      otpRecord.websiteHostname !== expectedBinding.websiteHostname
    ) {
      throw new Error('Company website changed since this code was issued. Please request a new code.');
    }

    if (otpRecord.attempts >= maxAttempts) {
      throw new Error('Too many failed attempts. This code is invalidated. Please request a new code.');
    }

    if (otpRecord.codeHash !== codeHash) {
      otpRecord.attempts += 1;
      if (usingMongo && otpRecord._id) {
        const db = await getDatabase();
        await db.collection<any>('otps').updateOne(
          { _id: otpRecord._id },
          { $inc: { attempts: 1 } }
        );
      }
      throw new Error('Incorrect verification code. Please check your inbox and try again.');
    }

    // Atomically mark as used (single-use enforcement)
    if (usingMongo && otpRecord._id) {
      const db = await getDatabase();
      const consumed = await db.collection<any>('otps').updateOne(
        { _id: otpRecord._id, usedAt: null },
        { $set: { usedAt: now } }
      );
      if (consumed.modifiedCount !== 1) {
        throw new Error('Verification code has already been used. Please request a new code.');
      }
    }
    if (otpRecord.targetEmail) {
      this.ephemeralOtps.delete(`${otpRecord.targetEmail}_${purpose}`);
    }
    this.ephemeralOtps.delete(`${cleanUserId}_${purpose}`);

    // If it's email verification, update the User
    if (purpose === 'EMAIL_VERIFICATION') {
      if (usingMongo) {
        const db = await getDatabase();
        const filter = ObjectId.isValid(cleanUserId)
          ? ({ $or: [{ _id: new ObjectId(cleanUserId) }, { _id: cleanUserId }] } as any)
          : ({ _id: cleanUserId } as any);
        await db.collection<any>('users').updateOne(filter, { $set: { emailVerified: true } });
      }
    }

    return true;
  }
}

export const otpService = new OtpService();
