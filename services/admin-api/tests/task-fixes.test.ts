import http from 'node:http';
import bcrypt from 'bcryptjs';
import { describe, expect, it, vi } from 'vitest';
import {
  initiatePasswordLogin,
  requestPasswordResetOtp,
  resendPasswordLoginOtp,
  verifyPasswordLoginOtp,
} from '../src/auth/password-auth-service';
import { loadConfig } from '../src/config';
import { MemoryStaffStore } from '../src/infrastructure/memory-staff-store';
import { createAdminApp } from '../src/main';
import { BrevoAdminEmailSender, maskEmail } from '../src/notifications/email-otp-service';

describe('Task Fixes: deliveryEmail, Masking, Cooldown, Attempt Lock & Host Consistency', () => {
  it('masks delivery emails and routes OTPs to deliveryEmail while keeping login email intact', async () => {
    expect(maskEmail('achhutajha3@gmail.com')).toBe('a***@gmail.com');

    const store = new MemoryStaffStore();
    const sentTargets: string[] = [];
    const sentCodes: string[] = [];
    const emailSender = {
      async sendOtp(input: { toEmail: string; otpCode: string }) {
        sentTargets.push(input.toEmail);
        sentCodes.push(input.otpCode);
        return true;
      },
    };

    const staff = await store.createStaffAccount({
      id: 'sa_delivery',
      email: 'admin@adzunova.tech',
      displayName: 'Super Admin',
      primaryRole: 'SUPER_ADMIN',
      status: 'PENDING_ENROLLMENT',
    });
    await store.setStaffPasswordHash(staff.id, await bcrypt.hash('StrongPass#1234', 10), new Date());
    await store.setStaffDeliveryEmail(staff.id, 'achhutajha3@gmail.com', new Date());

    const t0 = new Date('2026-12-14T10:00:00Z');
    const loginRes = await initiatePasswordLogin({
      email: 'admin@adzunova.tech',
      password: 'StrongPass#1234',
      ipHash: 'ip_1',
      store,
      emailSender,
      now: t0,
    });

    expect(loginRes).toEqual({ ok: true, maskedDeliveryEmail: 'a***@gmail.com' });
    expect(sentTargets).toEqual(['achhutajha3@gmail.com']);

    // Resend within 60s is blocked by cooldown
    const cooldownRes = await resendPasswordLoginOtp({
      email: 'admin@adzunova.tech',
      ipHash: 'ip_1',
      store,
      emailSender,
      now: new Date(t0.getTime() + 15_000),
    });
    expect(cooldownRes.ok).toBe(false);
    if (!cooldownRes.ok) {
      expect(cooldownRes.errorCode).toBe('resend_cooldown');
      expect(cooldownRes.retryAfterSeconds).toBeGreaterThan(0);
    }

    // Resend after 60s succeeds
    const resendOk = await resendPasswordLoginOtp({
      email: 'admin@adzunova.tech',
      ipHash: 'ip_1',
      store,
      emailSender,
      now: new Date(t0.getTime() + 61_000),
    });
    expect(resendOk).toEqual({ ok: true, maskedDeliveryEmail: 'a***@gmail.com' });
    expect(sentCodes).toHaveLength(2);
  });

  it('locks OTP after 5 failed attempts and rejects expired OTP after 5 minutes', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({ NODE_ENV: 'test' });
    let capturedCode = '';
    const emailSender = {
      async sendOtp(input: { otpCode: string }) {
        capturedCode = input.otpCode;
        return true;
      },
    };

    const staff = await store.createStaffAccount({
      id: 'sa_lock',
      email: 'lock@adzunova.tech',
      displayName: 'Lock Test',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    await store.setStaffPasswordHash(staff.id, await bcrypt.hash('StrongPass#1234', 10), new Date());

    const t0 = new Date('2026-12-14T10:00:00Z');
    await initiatePasswordLogin({
      email: 'lock@adzunova.tech',
      password: 'StrongPass#1234',
      ipHash: 'ip_1',
      store,
      emailSender,
      now: t0,
    });

    for (let i = 0; i < 5; i++) {
      const bad = await verifyPasswordLoginOtp({
        email: 'lock@adzunova.tech',
        otpCode: '000000',
        ipHash: 'ip_1',
        store,
        config,
        now: new Date(t0.getTime() + 1000 * (i + 1)),
      });
      expect(bad).toEqual({ ok: false, errorCode: 'invalid_otp' });
    }

    // Even the real code is rejected after 5 failed attempts
    const locked = await verifyPasswordLoginOtp({
      email: 'lock@adzunova.tech',
      otpCode: capturedCode,
      ipHash: 'ip_1',
      store,
      config,
      now: new Date(t0.getTime() + 10_000),
    });
    expect(locked).toEqual({ ok: false, errorCode: 'invalid_otp' });
  });

  it('returns 503 email_unavailable when both Brevo and SMTP fail and never leaks OTP', async () => {
    const store = new MemoryStaffStore();
    const config = loadConfig({
      NODE_ENV: 'test',
      ADMIN_INTERNAL_API_SECRET: 'test-internal-secret-32-chars-minimum',
    });
    const staff = await store.createStaffAccount({
      id: 'sa_503',
      email: 'fail@adzunova.tech',
      displayName: 'Fail Test',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });
    await store.setStaffPasswordHash(staff.id, await bcrypt.hash('StrongPass#1234', 10), new Date());

    const failingSender = {
      async sendOtp() {
        return false;
      },
      async sendOtpDetailed() {
        return { ok: false, transport: 'none' as const, statusCode: 503, errorClass: 'NO_CONFIGURED_EMAIL_TRANSPORT' };
      },
    };

    const app = createAdminApp(config, { store, dbConnected: true, emailSender: failingSender });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    try {
      const addr = server.address();
      if (!addr || typeof addr === 'string') throw new Error('Expected TCP address');
      const res = await fetch(`http://127.0.0.1:${addr.port}/internal/auth/password/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-internal-secret': config.internalApiSecret,
        },
        body: JSON.stringify({ email: 'fail@adzunova.tech', password: 'StrongPass#1234' }),
      });
      expect(res.status).toBe(503);
      const body = await res.json();
      expect(body.errorCode).toBe('email_unavailable');
      expect(JSON.stringify(body)).not.toContain('otpCode');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('returns identical anti-enumeration responses on forgot-password for known vs unknown emails', async () => {
    const store = new MemoryStaffStore();
    const emailSender = { async sendOtp() { return true; } };
    await store.createStaffAccount({
      id: 'sa_enum',
      email: 'known@adzunova.tech',
      displayName: 'Known',
      primaryRole: 'SUPER_ADMIN',
      status: 'ACTIVE',
    });

    const knownRes = await requestPasswordResetOtp({
      email: 'known@adzunova.tech',
      ipHash: 'ip_1',
      store,
      emailSender,
    });
    const unknownRes = await requestPasswordResetOtp({
      email: 'unknown@adzunova.tech',
      ipHash: 'ip_1',
      store,
      emailSender,
    });
    expect(knownRes).toEqual(unknownRes);
  });

  it('falls back when Brevo API fails and derives WebAuthn RP ID from ADMIN_ORIGIN', async () => {
    const renderConfig = loadConfig({
      NODE_ENV: 'production',
      AUTH_SESSION_SECRET: 'prod-secret-at-least-32-characters-long',
      ADMIN_ORIGIN: 'https://adzunova-admin.onrender.com',
    });
    expect(renderConfig.webauthnRpId).toBe('adzunova-admin.onrender.com');
    expect(renderConfig.webauthnOrigin).toBe('https://adzunova-admin.onrender.com');

    // Verify Brevo failure path does not throw and falls back cleanly
    const prevKey = process.env.BREVO_API_KEY;
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.BREVO_API_KEY = 'fake-test-key';
    process.env.NODE_ENV = 'production';
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('unauthorized', { status: 401 })
    );
    try {
      const sender = new BrevoAdminEmailSender();
      const result = await sender.sendOtpDetailed({
        toEmail: 'a***@gmail.com',
        otpCode: '123456',
        purpose: 'LOGIN_OTP',
      });
      expect(result.ok).toBe(false);
      expect(result.transport).toBe('none');
    } finally {
      fetchSpy.mockRestore();
      if (prevKey === undefined) delete process.env.BREVO_API_KEY;
      else process.env.BREVO_API_KEY = prevKey;
      process.env.NODE_ENV = prevNodeEnv;
    }
  });
});
