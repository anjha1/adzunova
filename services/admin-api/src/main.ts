import crypto from 'node:crypto';
import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { MongoClient } from 'mongodb';
import { Pool } from 'pg';
import { z } from 'zod';
import {
  buildGoogleAuthorizationUrl,
  createPkcePair,
  createPreLoginToken,
  exchangeGoogleCode,
  verifyGoogleIdToken,
  verifyPreLoginToken,
} from './auth/google-oidc';
import {
  activateBreakGlass,
  approveStaffInvitation,
  consumeRecoveryCodeLogin,
  createStaffInvitation,
  issueRecoveryCodes,
  revokeStaffPasskeyWithPolicy,
} from './auth/governance-service';
import { evaluateGoogleAdminLogin, hashOpaqueToken } from './auth/login-policy';
import {
  createIpRateLimitMiddleware,
  SlidingWindowRateLimiter,
} from './middleware/rate-limit';
import {
  BrevoAdminEmailSender,
  maskEmail,
  type AdminEmailSender,
} from './notifications/email-otp-service';
import {
  ConsoleSecurityAlertSink,
  dispatchSecurityAlert,
  type SecurityAlertSink,
} from './notifications/security-alerts';
import {
  completePasswordReset,
  initiatePasswordLogin,
  requestPasskeyMigrationRecoveryOtp,
  requestPasswordResetOtp,
  resendPasswordLoginOtp,
  verifyPasskeyMigrationRecovery,
  verifyPasswordLoginOtp,
  verifyPasswordResetOtp,
} from './auth/password-auth-service';
import {
  completeAuthenticationChallenge,
  completeRegistrationChallenge,
  createAuthenticationChallenge,
  createRegistrationChallenge,
  validateSessionToken,
} from './auth/webauthn-service';
import { assertIdentityModeAllowed, loadConfig, type AdminApiConfig } from './config';
import type { StaffStore } from './domain/staff-store';
import { MemoryStaffStore } from './infrastructure/memory-staff-store';
import { MongoStaffStore } from './infrastructure/mongo-staff-store';

function timingSafeSecretMatch(provided: string | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function createAdminApp(
  config: AdminApiConfig,
  opts: {
    pool?: Pool;
    store: StaffStore;
    dbConnected?: boolean;
    alertSink?: SecurityAlertSink;
    emailSender?: AdminEmailSender;
  }
): Express {
  const alertSink = opts.alertSink ?? new ConsoleSecurityAlertSink();
  const emailSender = opts.emailSender ?? new BrevoAdminEmailSender();
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.use((_req, res, next) => {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/robots.txt', (_req, res) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });

  app.get('/health/live', (_req, res) => {
    res.json({ ok: true, service: 'admin-api', status: 'LIVE' });
  });

  app.get('/health', async (_req, res) => {
    let activeStaffCount = 0;
    let healthy = opts.dbConnected ?? true;
    try {
      activeStaffCount = await opts.store.countActiveStaff();
    } catch {
      healthy = false;
    }

    res.status(healthy ? 200 : 503).json({
      ok: healthy,
      service: 'admin-api',
      identityMode: config.identityMode,
      liveMoneyMode: config.liveMoneyMode,
      adminOrigin: config.adminOrigin,
      webauthnRpId: config.webauthnRpId,
      googleRedirectUri: `${config.adminOrigin}/api/auth/google/callback`,
      activeStaffCount,
    });
  });

  const requireInternalSecret = (req: Request, res: Response, next: NextFunction) => {
    const provided = req.header('x-admin-internal-secret');
    if (!timingSafeSecretMatch(provided, config.internalApiSecret)) {
      return res.status(401).json({ error: 'Unauthorized internal request.' });
    }
    return next();
  };

  const authRateLimiter = createIpRateLimitMiddleware(
    new SlidingWindowRateLimiter(20, 60_000),
    'admin-auth'
  );

  app.post('/internal/auth/google/init', requireInternalSecret, authRateLimiter, async (req, res) => {
    if (!config.googleClientId || !config.googleClientSecret) {
      return res.status(503).json({
        errorCode: 'google_unreachable',
        message: 'Admin Google OAuth client is not configured.',
      });
    }

    const parsed = z
      .object({
        inviteToken: z.string().min(1).max(256).optional(),
      })
      .safeParse(req.body ?? {});

    const state = crypto.randomBytes(24).toString('base64url');
    const nonce = crypto.randomBytes(24).toString('base64url');
    const { codeVerifier, codeChallenge } = createPkcePair();

    const preLoginToken = await createPreLoginToken(
      {
        state,
        nonce,
        codeVerifier,
        inviteToken: parsed.success ? parsed.data.inviteToken : undefined,
      },
      config.sessionSecret
    );

    const authUrl = buildGoogleAuthorizationUrl({
      clientId: config.googleClientId,
      redirectUri: `${config.adminOrigin}/api/auth/google/callback`,
      state,
      nonce,
      codeChallenge,
      identityMode: config.identityMode,
      allowedGoogleDomain: config.allowedGoogleDomain,
    });

    return res.json({ authUrl, preLoginToken });
  });

  app.post('/internal/auth/google/callback', requireInternalSecret, authRateLimiter, async (req, res) => {
    if (!config.googleClientId || !config.googleClientSecret) {
      return res.status(503).json({ errorCode: 'google_unreachable' });
    }

    const parsed = z
      .object({
        code: z.string().min(1),
        state: z.string().min(1),
        preLoginToken: z.string().min(1),
        ipAddress: z.string().optional(),
        userAgent: z.string().optional(),
        requestId: z.string().optional(),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'denied' });
    }

    let preLogin;
    try {
      preLogin = await verifyPreLoginToken(parsed.data.preLoginToken, config.sessionSecret);
    } catch {
      return res.status(401).json({ errorCode: 'denied' });
    }

    if (preLogin.state !== parsed.data.state) {
      return res.status(401).json({ errorCode: 'denied' });
    }

    let idToken: string;
    try {
      const tokens = await exchangeGoogleCode({
        code: parsed.data.code,
        codeVerifier: preLogin.codeVerifier,
        clientId: config.googleClientId,
        clientSecret: config.googleClientSecret,
        redirectUri: `${config.adminOrigin}/api/auth/google/callback`,
      });
      idToken = tokens.idToken;
    } catch {
      return res.status(502).json({ errorCode: 'google_unreachable' });
    }

    let claims;
    try {
      claims = await verifyGoogleIdToken(idToken, {
        clientId: config.googleClientId,
        expectedNonce: preLogin.nonce,
      });
    } catch {
      return res.status(401).json({ errorCode: 'denied' });
    }

    const ipHash = hashOpaqueToken(parsed.data.ipAddress || 'unknown');
    const outcome = await evaluateGoogleAdminLogin({
      claims,
      inviteToken: preLogin.inviteToken,
      ipHash,
      userAgent: parsed.data.userAgent,
      requestId: parsed.data.requestId,
      config,
      store: opts.store,
    });

    if (!outcome.ok) {
      return res.status(403).json({ errorCode: outcome.errorCode });
    }

    return res.json({
      nextStep: outcome.nextStep,
      sessionToken: outcome.sessionToken,
    });
  });

  app.post('/internal/auth/password/login', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        password: z.string().min(1).max(200),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'invalid_credentials' });
    }

    const result = await initiatePasswordLogin({
      email: parsed.data.email,
      password: parsed.data.password,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      store: opts.store,
      emailSender,
    });

    if (!result.ok) {
      const status =
        result.errorCode === 'email_unavailable'
          ? 503
          : result.errorCode === 'resend_cooldown'
            ? 429
            : 401;
      return res.status(status).json({
        errorCode: result.errorCode,
        retryAfterSeconds: result.retryAfterSeconds,
      });
    }

    return res.json({
      ok: true,
      otpRequired: true,
      maskedDeliveryEmail: result.maskedDeliveryEmail,
    });
  });

  app.post('/internal/auth/password/resend-otp', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'invalid_request' });
    }

    const result = await resendPasswordLoginOtp({
      email: parsed.data.email,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      store: opts.store,
      emailSender,
    });

    if (!result.ok) {
      return res
        .status(result.errorCode === 'resend_cooldown' ? 429 : 503)
        .json({
          errorCode: result.errorCode,
          retryAfterSeconds: result.retryAfterSeconds,
        });
    }

    return res.json({
      ok: true,
      maskedDeliveryEmail: result.maskedDeliveryEmail,
    });
  });

  app.post('/internal/admin/diagnostics/test-email', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({ email: z.string().email() })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid staff email required.' });
    }

    const account = await opts.store.findAccountByEmail(parsed.data.email);
    if (!account) {
      return res.status(404).json({ error: 'Staff account not found.' });
    }

    const target = (account.deliveryEmail || account.email).toLowerCase();
    const deliveryResult = emailSender.sendDiagnosticEmail
      ? await emailSender.sendDiagnosticEmail({ toEmail: target })
      : {
          ok: await emailSender.sendOtp({
            toEmail: target,
            otpCode: 'DIAGNOSTIC',
            purpose: 'LOGIN_OTP',
          }),
          transport: 'smtp' as const,
        };

    return res.status(deliveryResult.ok ? 200 : 503).json({
      ok: deliveryResult.ok,
      transport: deliveryResult.transport,
      statusCode: deliveryResult.statusCode ?? null,
      messageId: deliveryResult.messageId ?? null,
      errorClass: deliveryResult.errorClass ?? null,
      maskedRecipient: maskEmail(target),
    });
  });

  app.post('/internal/auth/password/verify-otp', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        otpCode: z.string().min(6).max(6),
        ipAddress: z.string().optional(),
        userAgent: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ errorCode: 'invalid_otp' });
    }

    const result = await verifyPasswordLoginOtp({
      email: parsed.data.email,
      otpCode: parsed.data.otpCode,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      userAgent: parsed.data.userAgent,
      store: opts.store,
      config,
    });

    if (!result.ok) {
      return res.status(401).json({ errorCode: result.errorCode });
    }

    return res.json({
      nextStep: result.nextStep,
      sessionToken: result.sessionToken,
    });
  });

  app.post('/internal/auth/password/forgot', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.json({ ok: true });
    }

    await requestPasswordResetOtp({
      email: parsed.data.email,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      store: opts.store,
      emailSender,
    });

    return res.json({ ok: true });
  });

  app.post('/internal/auth/password/verify-reset-otp', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        otpCode: z.string().min(6).max(6),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Please enter a valid 6-digit code.' });
    }

    const result = await verifyPasswordResetOtp({
      email: parsed.data.email,
      otpCode: parsed.data.otpCode,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      store: opts.store,
      config,
    });

    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({ ok: true, resetToken: result.resetToken });
  });

  app.post('/internal/auth/password/reset', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        email: z.string().email(),
        otpCode: z.string().min(6).max(6).optional(),
        resetToken: z.string().min(10).optional(),
        newPassword: z.string().min(12).max(200),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success || (!parsed.data.otpCode && !parsed.data.resetToken)) {
      return res.status(400).json({
        error: 'Valid email, verification, and password (min 12 characters) required.',
      });
    }

    const result = await completePasswordReset({
      email: parsed.data.email,
      otpCode: parsed.data.otpCode,
      resetToken: parsed.data.resetToken,
      newPassword: parsed.data.newPassword,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      store: opts.store,
      config,
    });

    if (!result.ok) {
      return res.status(400).json({ error: result.error });
    }

    return res.json({ ok: true });
  });

  app.post('/internal/auth/session/introspect', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        allowedStates: z
          .array(z.enum(['ENROLLMENT_REQUIRED', 'RECOVERY_REQUIRED', 'MFA_PENDING', 'ACTIVE']))
          .default(['ACTIVE']),
        touchIdle: z.boolean().default(true),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      return res.status(401).json({ ok: false });
    }

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: parsed.data.allowedStates,
      store: opts.store,
      config,
      touchIdle: parsed.data.touchIdle,
    });

    if (!validated) {
      return res.status(401).json({ ok: false });
    }

    const now = new Date();
    const passkeyCount = await opts.store.countActivePasskeysForRpId(
      validated.account.id,
      config.webauthnRpId
    );
    const totalPasskeyCount = await opts.store.countActivePasskeys(validated.account.id);
    const activeSessions = await opts.store.listActiveSessions(validated.account.id, now);
    const stepUpActive =
      !!validated.session.stepUpUntil &&
      validated.session.stepUpUntil.getTime() > now.getTime();

    return res.json({
      ok: true,
      session: {
        id: validated.session.id,
        state: validated.session.state,
        stepUpActive,
        stepUpUntil: validated.session.stepUpUntil?.toISOString() ?? null,
        idleExpiresAt: validated.session.idleExpiresAt.toISOString(),
        expiresAt: validated.session.expiresAt.toISOString(),
      },
      staff: {
        id: validated.account.id,
        email: validated.account.email,
        displayName: validated.account.displayName,
        primaryRole: validated.account.primaryRole,
        status: validated.account.status,
      },
      passkeyCount,
      legacyPasskeyCount: Math.max(0, totalPasskeyCount - passkeyCount),
      webauthnRpId: config.webauthnRpId,
      activeSessionsCount: activeSessions.length,
    });
  });

  app.post('/internal/auth/recovery/passkey/send-otp', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(401).json({ error: 'Unauthorized' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['RECOVERY_REQUIRED'],
      store: opts.store,
      config,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });

    const result = await requestPasskeyMigrationRecoveryOtp({
      session: validated.session,
      account: validated.account,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      store: opts.store,
      emailSender,
    });

    if (!result.ok) {
      return res
        .status(result.errorCode === 'resend_cooldown' ? 429 : 503)
        .json({
          errorCode: result.errorCode,
          retryAfterSeconds: result.retryAfterSeconds,
        });
    }

    return res.json({ ok: true, maskedDeliveryEmail: result.maskedDeliveryEmail });
  });

  app.post('/internal/auth/recovery/passkey/verify', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        method: z.enum(['recovery_code', 'email_otp']),
        code: z.string().min(6).max(32),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid verification payload.' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['RECOVERY_REQUIRED'],
      store: opts.store,
      config,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });

    const result = await verifyPasskeyMigrationRecovery({
      session: validated.session,
      account: validated.account,
      method: parsed.data.method,
      code: parsed.data.code,
      ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
      store: opts.store,
      config,
    });

    if (!result.ok) {
      return res.status(401).json({ error: result.error });
    }

    return res.json({ ok: true, nextStep: 'enroll' });
  });

  app.post(
    '/internal/auth/webauthn/register/options',
    requireInternalSecret,
    async (req, res) => {
      const parsed = z
        .object({ sessionToken: z.string().min(1) })
        .safeParse(req.body ?? {});
      if (!parsed.success) return res.status(401).json({ error: 'Unauthorized' });

      const validated = await validateSessionToken(parsed.data.sessionToken, {
        allowedStates: ['ENROLLMENT_REQUIRED', 'ACTIVE'],
        store: opts.store,
        config,
      });
      if (!validated) return res.status(401).json({ error: 'Unauthorized' });

      if (
        validated.session.state === 'ACTIVE' &&
        (!validated.session.stepUpUntil ||
          validated.session.stepUpUntil.getTime() <= Date.now())
      ) {
        return res.status(403).json({ errorCode: 'step_up_required' });
      }

      const options = await createRegistrationChallenge({
        account: validated.account,
        store: opts.store,
        config,
      });
      return res.json(options);
    }
  );

  app.post(
    '/internal/auth/webauthn/register/verify',
    requireInternalSecret,
    async (req, res) => {
      const parsed = z
        .object({
          sessionToken: z.string().min(1),
          response: z.any(),
          label: z.string().min(1).max(80).default('Security Key'),
          isHardwareKey: z.boolean().default(false),
          ipAddress: z.string().optional(),
          userAgent: z.string().optional(),
        })
        .safeParse(req.body ?? {});
      if (!parsed.success) return res.status(400).json({ error: 'Invalid payload' });

      const validated = await validateSessionToken(parsed.data.sessionToken, {
        allowedStates: ['ENROLLMENT_REQUIRED', 'ACTIVE'],
        store: opts.store,
        config,
      });
      if (!validated) return res.status(401).json({ error: 'Unauthorized' });

      try {
        const result = await completeRegistrationChallenge({
          session: validated.session,
          account: validated.account,
          response: parsed.data.response,
          label: parsed.data.label,
          isHardwareKey: parsed.data.isHardwareKey,
          ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
          userAgent: parsed.data.userAgent,
          store: opts.store,
          config,
        });
        return res.json(result);
      } catch (err) {
        return res.status(400).json({
          error: err instanceof Error ? err.message : 'Passkey registration failed.',
        });
      }
    }
  );

  app.post('/internal/auth/webauthn/auth/options', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        purpose: z.enum(['authentication', 'step_up']).default('authentication'),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(401).json({ error: 'Unauthorized' });

    const allowedStates: ('MFA_PENDING' | 'ACTIVE')[] =
      parsed.data.purpose === 'step_up' ? ['ACTIVE'] : ['MFA_PENDING'];

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates,
      store: opts.store,
      config,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const options = await createAuthenticationChallenge({
        account: validated.account,
        purpose: parsed.data.purpose,
        store: opts.store,
        config,
      });
      return res.json(options);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to start passkey verification.',
      });
    }
  });

  app.post('/internal/auth/webauthn/auth/verify', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        purpose: z.enum(['authentication', 'step_up']).default('authentication'),
        response: z.any(),
        ipAddress: z.string().optional(),
        userAgent: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid payload' });

    const allowedStates: ('MFA_PENDING' | 'ACTIVE')[] =
      parsed.data.purpose === 'step_up' ? ['ACTIVE'] : ['MFA_PENDING'];

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates,
      store: opts.store,
      config,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const result = await completeAuthenticationChallenge({
        session: validated.session,
        account: validated.account,
        purpose: parsed.data.purpose,
        response: parsed.data.response,
        ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
        userAgent: parsed.data.userAgent,
        store: opts.store,
        config,
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Passkey verification failed.',
      });
    }
  });

  app.post('/internal/auth/logout', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        everywhere: z.boolean().default(false),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.json({ ok: true });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['ENROLLMENT_REQUIRED', 'MFA_PENDING', 'ACTIVE'],
      store: opts.store,
      config,
      touchIdle: false,
    });
    if (validated) {
      const now = new Date();
      if (parsed.data.everywhere) {
        await opts.store.revokeAllSessions(validated.account.id, now);
      } else {
        await opts.store.revokeSession(validated.session.id, now);
      }
      await opts.store.appendAuditLog({
        actorStaffId: validated.account.id,
        action: parsed.data.everywhere ? 'ADMIN_LOGOUT_EVERYWHERE' : 'ADMIN_LOGOUT',
        targetType: 'staff_session',
        targetId: validated.session.id,
      });
    }
    return res.json({ ok: true });
  });

  app.post('/internal/admin/invitations', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        email: z.string().email(),
        role: z.string().min(2).max(40),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid invitation payload' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['ACTIVE'],
      store: opts.store,
      config,
    });
    if (!validated || validated.account.primaryRole !== 'SUPER_ADMIN') {
      return res.status(403).json({ error: 'Super Admin required' });
    }
    if (
      !validated.session.stepUpUntil ||
      validated.session.stepUpUntil.getTime() <= Date.now()
    ) {
      return res.status(403).json({ errorCode: 'step_up_required' });
    }

    const result = await createStaffInvitation({
      actor: validated.account,
      email: parsed.data.email,
      role: parsed.data.role,
      store: opts.store,
    });
    return res.status(201).json(result);
  });

  app.post('/internal/admin/invitations/approve', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        invitationId: z.string().min(1),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid payload' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['ACTIVE'],
      store: opts.store,
      config,
    });
    if (!validated || validated.account.primaryRole !== 'SUPER_ADMIN') {
      return res.status(403).json({ error: 'Super Admin required' });
    }
    if (
      !validated.session.stepUpUntil ||
      validated.session.stepUpUntil.getTime() <= Date.now()
    ) {
      return res.status(403).json({ errorCode: 'step_up_required' });
    }

    try {
      await approveStaffInvitation({
        approver: validated.account,
        invitationId: parsed.data.invitationId,
        store: opts.store,
      });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(403).json({
        error: err instanceof Error ? err.message : 'Approval rejected.',
      });
    }
  });

  app.post('/internal/auth/recovery-codes/generate', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({ sessionToken: z.string().min(1) })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(401).json({ error: 'Unauthorized' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['ACTIVE'],
      store: opts.store,
      config,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });
    if (
      !validated.session.stepUpUntil ||
      validated.session.stepUpUntil.getTime() <= Date.now()
    ) {
      return res.status(403).json({ errorCode: 'step_up_required' });
    }

    const codes = await issueRecoveryCodes({
      staffId: validated.account.id,
      store: opts.store,
    });
    return res.json({ codes });
  });

  app.post('/internal/auth/recovery-codes/verify', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        code: z.string().min(6),
        ipAddress: z.string().optional(),
        userAgent: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid payload' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['MFA_PENDING'],
      store: opts.store,
      config,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });

    try {
      const result = await consumeRecoveryCodeLogin({
        session: validated.session,
        account: validated.account,
        code: parsed.data.code,
        ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
        userAgent: parsed.data.userAgent,
        store: opts.store,
        config,
      });
      return res.json({ verified: true, activatedSessionToken: result.rawSessionToken });
    } catch {
      return res.status(401).json({ error: 'Invalid or already used recovery code.' });
    }
  });

  app.post('/internal/auth/break-glass/activate', requireInternalSecret, authRateLimiter, async (req, res) => {
    const parsed = z
      .object({
        secretA: z.string().min(8),
        secretB: z.string().min(8),
        reason: z.string().min(10).max(500),
        ipAddress: z.string().optional(),
        userAgent: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Both custodian secrets and incident reason required.' });
    }

    try {
      const result = await activateBreakGlass({
        secretA: parsed.data.secretA,
        secretB: parsed.data.secretB,
        reason: parsed.data.reason,
        ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
        userAgent: parsed.data.userAgent,
        store: opts.store,
      });
      await dispatchSecurityAlert(alertSink, {
        event: 'ADMIN_BREAK_GLASS_ACTIVATED',
        severity: 'CRITICAL',
        targetId: result.incidentId,
        summary: 'Dual-custodian break-glass emergency session activated.',
      });
      return res.json({
        ok: true,
        incidentId: result.incidentId,
        sessionToken: result.rawSessionToken,
        expiresAt: result.expiresAt.toISOString(),
      });
    } catch (err) {
      return res.status(403).json({
        error: err instanceof Error ? err.message : 'Break-glass activation denied.',
      });
    }
  });

  app.post('/internal/auth/security/summary', requireInternalSecret, async (req, res) => {
    const parsed = z.object({ sessionToken: z.string().min(1) }).safeParse(req.body ?? {});
    if (!parsed.success) return res.status(401).json({ error: 'Unauthorized' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['ACTIVE'],
      store: opts.store,
      config,
      touchIdle: false,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });

    const now = new Date();
    const passkeys = await opts.store.listActivePasskeys(validated.account.id);
    const sessions = await opts.store.listActiveSessions(validated.account.id, now);
    const stepUpActive =
      !!validated.session.stepUpUntil &&
      validated.session.stepUpUntil.getTime() > now.getTime();

    return res.json({
      staff: {
        id: validated.account.id,
        email: validated.account.email,
        displayName: validated.account.displayName,
        primaryRole: validated.account.primaryRole,
      },
      stepUpActive,
      stepUpUntil: validated.session.stepUpUntil?.toISOString() ?? null,
      passkeys: passkeys.map((p) => ({
        id: p.id,
        credentialId: p.credentialId,
        label: p.label,
        isHardwareKey: p.isHardwareKey,
        deviceType: p.deviceType,
        lastUsedAt: p.lastUsedAt?.toISOString() ?? null,
        createdAt: p.createdAt.toISOString(),
      })),
      sessions: sessions.map((s) => ({
        id: s.id,
        isCurrent: s.id === validated.session.id,
        userAgent: s.userAgent ?? 'Unknown browser',
        ipPrefix: s.ipHash.slice(0, 10),
        createdAt: s.createdAt.toISOString(),
        idleExpiresAt: s.idleExpiresAt.toISOString(),
        expiresAt: s.expiresAt.toISOString(),
      })),
    });
  });

  app.post('/internal/auth/security/sessions/revoke', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({ sessionToken: z.string().min(1), targetSessionId: z.string().min(1) })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid payload' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['ACTIVE'],
      store: opts.store,
      config,
      touchIdle: false,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });

    const sessions = await opts.store.listActiveSessions(validated.account.id, new Date());
    const target = sessions.find((s) => s.id === parsed.data.targetSessionId);
    if (!target) return res.status(404).json({ error: 'Session not found' });

    await opts.store.revokeSession(target.id, new Date());
    await opts.store.appendAuditLog({
      actorStaffId: validated.account.id,
      action: 'ADMIN_SESSION_REVOKED',
      targetType: 'staff_session',
      targetId: target.id,
    });

    return res.json({ ok: true, revokedCurrent: target.id === validated.session.id });
  });

  app.post('/internal/auth/security/passkeys/revoke', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        sessionToken: z.string().min(1),
        credentialId: z.string().min(1),
        ipAddress: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid payload' });

    const validated = await validateSessionToken(parsed.data.sessionToken, {
      allowedStates: ['ACTIVE'],
      store: opts.store,
      config,
    });
    if (!validated) return res.status(401).json({ error: 'Unauthorized' });
    if (
      !validated.session.stepUpUntil ||
      validated.session.stepUpUntil.getTime() <= Date.now()
    ) {
      return res.status(403).json({ errorCode: 'step_up_required' });
    }

    try {
      await revokeStaffPasskeyWithPolicy({
        staffId: validated.account.id,
        credentialId: parsed.data.credentialId,
        ipHash: hashOpaqueToken(parsed.data.ipAddress || 'unknown'),
        store: opts.store,
      });
      await dispatchSecurityAlert(alertSink, {
        event: 'ADMIN_PASSKEY_REVOKED',
        severity: 'HIGH',
        actorStaffId: validated.account.id,
        targetId: parsed.data.credentialId,
        summary: 'Admin passkey was revoked.',
      });
      return res.json({ ok: true });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to revoke passkey.',
      });
    }
  });

  return app;
}

async function bootstrap() {
  const config = loadConfig();
  let store: StaffStore;
  let dbConnected = true;

  if (config.mongodbUri) {
    const client = new MongoClient(config.mongodbUri);
    await client.connect();
    const mongoStore = new MongoStaffStore(client.db(config.mongodbDbName));
    await mongoStore.ensureIndexes();
    store = mongoStore;
  } else if (config.nodeEnv === 'production') {
    throw new Error('MONGODB_URI is required in production for admin-api.');
  } else {
    store = new MemoryStaffStore();
    dbConnected = false;
    console.warn('[admin-api] Running with in-memory StaffStore (dev only).');
  }

  const activeStaffCount = await store.countActiveStaff();
  assertIdentityModeAllowed(config.identityMode, {
    liveMoneyMode: config.liveMoneyMode,
    activeStaffCount,
  });

  const app = createAdminApp(config, { store, dbConnected });
  app.listen(config.port, () => {
    console.log(
      `[admin-api] Listening on port ${config.port} (mode=${config.identityMode}, db=${config.mongodbUri ? config.mongodbDbName : 'memory'})`
    );
  });
}

if (require.main === module) {
  bootstrap().catch((err) => {
    console.error('[admin-api] Fatal startup error:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
