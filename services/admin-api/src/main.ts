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
  getNavGroupsForRole,
  getPermissionsForRole,
  hasPermission,
  ROLE_CATALOG,
  type AdminPermission,
} from './auth/rbac';
import {
  completeAuthenticationChallenge,
  completeRegistrationChallenge,
  createAuthenticationChallenge,
  createRegistrationChallenge,
  validateSessionToken,
} from './auth/webauthn-service';
import { assertIdentityModeAllowed, loadConfig, type AdminApiConfig } from './config';
import type { OpsStore } from './domain/ops-store';
import type { StaffStore } from './domain/staff-store';
import { MemoryOpsStore } from './infrastructure/memory-ops-store';
import { MemoryStaffStore } from './infrastructure/memory-staff-store';
import { MongoOpsStore } from './infrastructure/mongo-ops-store';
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
    opsStore?: OpsStore;
    dbConnected?: boolean;
    alertSink?: SecurityAlertSink;
    emailSender?: AdminEmailSender;
  }
): Express {
  const alertSink = opts.alertSink ?? new ConsoleSecurityAlertSink();
  const emailSender = opts.emailSender ?? new BrevoAdminEmailSender();
  const opsStore =
    opts.opsStore ??
    (opts.store instanceof MemoryStaffStore ? new MemoryOpsStore(opts.store) : undefined);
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
      permissions: getPermissionsForRole(validated.account.primaryRole),
      navGroups: getNavGroupsForRole(validated.account.primaryRole),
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

  // ============================================================================
  // OPERATIONS PORTAL ROUTES (RBAC + Step-Up Enforced)
  // ============================================================================
  async function requireOpsAuth(
    req: Request,
    res: Response,
    permission: AdminPermission,
    requireStepUp = false
  ) {
    const token = typeof req.body?.sessionToken === 'string' ? req.body.sessionToken : '';
    const validated = await validateSessionToken(token, {
      allowedStates: ['ACTIVE'],
      store: opts.store,
      config,
    });
    if (!validated) {
      res.status(401).json({ error: 'Unauthorized' });
      return null;
    }
    if (!hasPermission(validated.account.primaryRole, permission)) {
      res.status(403).json({ error: 'Forbidden: insufficient role permissions.' });
      return null;
    }
    if (
      requireStepUp &&
      (!validated.session.stepUpUntil || validated.session.stepUpUntil.getTime() <= Date.now())
    ) {
      res.status(403).json({ errorCode: 'step_up_required', error: 'Fresh passkey step-up required.' });
      return null;
    }
    if (!opsStore) {
      res.status(503).json({ error: 'Operations store unavailable.' });
      return null;
    }
    return validated;
  }

  app.post('/internal/ops/dashboard', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'dashboard:read');
    if (!auth) return;
    const summary = await opsStore!.getDashboardSummary(auth.account.primaryRole);
    return res.json(summary);
  });

  app.post('/internal/ops/search', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'dashboard:read');
    if (!auth) return;
    const q = typeof req.body?.q === 'string' ? req.body.q : '';
    const results = await opsStore!.globalSearch(q, auth.account.primaryRole);
    return res.json({ results });
  });

  app.post('/internal/ops/brands', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'brands:read');
    if (!auth) return;
    const parsed = z
      .object({
        q: z.string().optional(),
        accountStatus: z.string().optional(),
        verificationStatus: z.string().optional(),
        emailVerified: z.string().optional(),
        onboarding: z.string().optional(),
        sort: z.string().optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid query parameters.' });
    return res.json(await opsStore!.listBrands(parsed.data));
  });

  app.post('/internal/ops/brands/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'brands:read');
    if (!auth) return;
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const detail = await opsStore!.getBrandDetail(userId);
    if (!detail) return res.status(404).json({ error: 'Brand not found.' });
    return res.json(detail);
  });

  app.post('/internal/ops/brands/reveal', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 't3:reveal', true);
    if (!auth) return;
    const parsed = z
      .object({
        userId: z.string().min(1),
        field: z.enum(['pan', 'gstin', 'cin', 'contactEmail']),
        reason: z.string().trim().min(5).max(300),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Valid field and reason (min 5 chars) required.' });
    const value = await opsStore!.revealBrandSensitiveField(parsed.data.userId, parsed.data.field);
    await opts.store.appendAuditLog({
      actorStaffId: auth.account.id,
      action: 'ADMIN_T3_REVEAL',
      targetType: 'brand_profile',
      targetId: parsed.data.userId,
      reason: parsed.data.reason,
      metadata: { field: parsed.data.field },
    });
    return res.json({ field: parsed.data.field, value });
  });

  app.post('/internal/ops/brands/action', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'brands:write');
    if (!auth) return;
    const parsed = z
      .object({
        userId: z.string().min(1),
        action: z.enum([
          'REQUEST_INFO',
          'ADD_NOTE',
          'APPROVE_VERIFICATION',
          'RESTRICT',
          'SUSPEND',
          'REINSTATE',
        ]),
        expectedCurrentStatus: z.string().optional(),
        reason: z.string().trim().min(5).max(500),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Action and reason (min 5 chars) required.' });
    const result = await opsStore!.applyBrandAction({
      ...parsed.data,
      actorStaffId: auth.account.id,
    });
    if (!result.ok) {
      return res.status(result.code === 'STALE_STATE' ? 409 : 404).json({ error: result.detail });
    }
    return res.json(result);
  });

  app.post('/internal/ops/creators', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'creators:read');
    if (!auth) return;
    const parsed = z
      .object({
        q: z.string().optional(),
        accountStatus: z.string().optional(),
        profileStatus: z.string().optional(),
        category: z.string().optional(),
        platform: z.string().optional(),
        sort: z.string().optional(),
        page: z.coerce.number().int().min(1).default(1),
        limit: z.coerce.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid query parameters.' });
    return res.json(await opsStore!.listCreators(parsed.data));
  });

  app.post('/internal/ops/creators/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'creators:read');
    if (!auth) return;
    const userId = typeof req.body?.userId === 'string' ? req.body.userId : '';
    const detail = await opsStore!.getCreatorDetail(userId);
    if (!detail) return res.status(404).json({ error: 'Creator not found.' });
    return res.json(detail);
  });

  app.post('/internal/ops/creators/action', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'creators:write');
    if (!auth) return;
    const parsed = z
      .object({
        userId: z.string().min(1),
        action: z.enum([
          'REQUEST_INFO',
          'ADD_NOTE',
          'VERIFY_PROFILE',
          'MODERATE_PROFILE',
          'RESTRICT',
          'SUSPEND',
          'REINSTATE',
        ]),
        expectedCurrentStatus: z.string().optional(),
        reason: z.string().trim().min(5).max(500),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Action and reason (min 5 chars) required.' });
    const result = await opsStore!.applyCreatorAction({
      ...parsed.data,
      actorStaffId: auth.account.id,
    });
    if (!result.ok) {
      return res.status(result.code === 'STALE_STATE' ? 409 : 404).json({ error: result.detail });
    }
    return res.json(result);
  });

  app.post('/internal/ops/staff', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'staff:read');
    if (!auth) return;
    const parsed = z
      .object({
        q: z.string().optional(),
        role: z.string().optional(),
        status: z.string().optional(),
        invitationState: z.string().optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Invalid query.' });
    const data = await opsStore!.listPortalStaff(parsed.data);
    return res.json({
      ...data,
      roleCatalog: Object.values(ROLE_CATALOG),
    });
  });

  app.post('/internal/ops/staff/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'staff:read');
    if (!auth) return;
    const staffId = typeof req.body?.staffId === 'string' ? req.body.staffId : '';
    const detail = await opsStore!.getPortalStaffDetail(staffId);
    if (!detail) return res.status(404).json({ error: 'Staff member not found.' });
    return res.json(detail);
  });

  app.post('/internal/ops/staff/invite', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'staff:invite', true);
    if (!auth) return;
    const parsed = z
      .object({
        email: z.string().email(),
        role: z.string().min(2).max(40),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Valid staff email and role required.' });

    const normalizedEmail = parsed.data.email.trim().toLowerCase();
    const normalizedRole = parsed.data.role.trim().toUpperCase();
    if (!ROLE_CATALOG[normalizedRole]) {
      return res.status(400).json({ error: 'Unknown role in catalog.' });
    }

    const allowedDomain = config.allowedGoogleDomain.toLowerCase();
    if (!normalizedEmail.endsWith(`@${allowedDomain}`)) {
      return res.status(400).json({
        error: `Staff email must belong to the approved @${allowedDomain} domain.`,
      });
    }

    const existingStaff = await opts.store.findAccountByEmail(normalizedEmail);
    if (existingStaff) {
      return res.status(409).json({ error: 'An active or existing staff record already uses this email.' });
    }
    const duplicateInvite = await opsStore!.findPendingInvitationByEmail(normalizedEmail);
    if (duplicateInvite) {
      return res.status(409).json({ error: 'A pending invitation already exists for this email.' });
    }

    const result = await createStaffInvitation({
      actor: auth.account,
      email: normalizedEmail,
      role: normalizedRole,
      store: opts.store,
    });

    return res.status(201).json({
      ...result,
      inviteUrl: `${config.adminOrigin}/login?invite=${encodeURIComponent(result.rawToken)}`,
    });
  });

  app.post('/internal/ops/staff/invitations/approve', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'staff:approve', true);
    if (!auth) return;
    const invitationId = typeof req.body?.invitationId === 'string' ? req.body.invitationId : '';
    try {
      await approveStaffInvitation({
        approver: auth.account,
        invitationId,
        store: opts.store,
      });
      return res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Approval rejected.';
      return res.status(msg === 'SELF_APPROVAL_FORBIDDEN' ? 403 : 400).json({ error: msg });
    }
  });

  app.post('/internal/ops/staff/invitations/revoke', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'staff:invite', true);
    if (!auth) return;
    const invitationId = typeof req.body?.invitationId === 'string' ? req.body.invitationId : '';
    const ok = await opsStore!.revokeStaffInvitation(invitationId, new Date());
    if (!ok) return res.status(404).json({ error: 'Invitation not found or already used.' });
    await opts.store.appendAuditLog({
      actorStaffId: auth.account.id,
      action: 'ADMIN_INVITATION_REVOKED',
      targetType: 'staff_invitation',
      targetId: invitationId,
    });
    return res.json({ ok: true });
  });

  app.post('/internal/ops/staff/invitations/resend', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'staff:invite', true);
    if (!auth) return;
    const invitationId = typeof req.body?.invitationId === 'string' ? req.body.invitationId : '';
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const refreshed = await opsStore!.refreshInvitationExpiry(
      invitationId,
      hashOpaqueToken(rawToken),
      new Date(Date.now() + 48 * 60 * 60 * 1000)
    );
    if (!refreshed) return res.status(404).json({ error: 'Invitation not found or already accepted.' });
    await opts.store.appendAuditLog({
      actorStaffId: auth.account.id,
      action: 'ADMIN_INVITATION_RESENT',
      targetType: 'staff_invitation',
      targetId: invitationId,
    });
    return res.json({
      ok: true,
      inviteUrl: `${config.adminOrigin}/login?invite=${encodeURIComponent(rawToken)}`,
    });
  });

  app.post('/internal/ops/staff/update', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'staff:manage', true);
    if (!auth) return;
    const parsed = z
      .object({
        staffId: z.string().min(1),
        newRole: z.string().optional(),
        newStatus: z.enum(['ACTIVE', 'SUSPENDED']).optional(),
        reason: z.string().trim().min(5).max(500),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) return res.status(400).json({ error: 'Valid staffId and reason required.' });

    if (parsed.data.staffId === auth.account.id) {
      return res.status(403).json({ error: 'Self-assignment or self-suspension is forbidden.' });
    }
    if (parsed.data.newRole && !ROLE_CATALOG[parsed.data.newRole.toUpperCase()]) {
      return res.status(400).json({ error: 'Unknown role in catalog.' });
    }

    const updated = await opsStore!.updateStaffRoleAndStatus({
      staffId: parsed.data.staffId,
      newRole: parsed.data.newRole?.toUpperCase(),
      newStatus: parsed.data.newStatus,
      now: new Date(),
    });
    if (!updated.ok) return res.status(404).json({ error: 'Staff account not found.' });

    await opts.store.appendAuditLog({
      actorStaffId: auth.account.id,
      action: 'ADMIN_STAFF_UPDATED',
      targetType: 'staff_account',
      targetId: parsed.data.staffId,
      reason: parsed.data.reason,
      metadata: {
        beforeRole: updated.beforeRole,
        afterRole: parsed.data.newRole?.toUpperCase() ?? updated.beforeRole,
        beforeStatus: updated.beforeStatus,
        afterStatus: parsed.data.newStatus ?? updated.beforeStatus,
      },
    });

    return res.json({ ok: true });
  });

  app.post('/internal/ops/verification', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'dashboard:read');
    if (!auth) return;
    if (
      !hasPermission(auth.account.primaryRole, 'brands:read') &&
      !hasPermission(auth.account.primaryRole, 'creators:read')
    ) {
      return res.status(403).json({ error: 'Forbidden: verification queue access denied.' });
    }

    const parsed = z
      .object({
        view: z.enum(['all', 'assigned', 'unassigned', 'awaiting_evidence', 'second_review']).optional(),
        q: z.string().max(120).optional(),
        entityType: z.enum(['BRAND', 'CREATOR']).optional(),
        reviewState: z
          .enum(['PENDING', 'IN_REVIEW', 'AWAITING_EVIDENCE', 'NEEDS_SECOND_REVIEW', 'APPROVED', 'REJECTED'])
          .optional(),
        assignee: z.string().max(80).optional(),
        submittedFrom: z.string().max(40).optional(),
        submittedTo: z.string().max(40).optional(),
        sort: z.enum(['submitted_asc', 'submitted_desc']).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid verification queue query.' });
    }

    if (
      parsed.data.entityType === 'BRAND' &&
      !hasPermission(auth.account.primaryRole, 'brands:read')
    ) {
      return res.status(403).json({ error: 'Forbidden: brands:read required.' });
    }
    if (
      parsed.data.entityType === 'CREATOR' &&
      !hasPermission(auth.account.primaryRole, 'creators:read')
    ) {
      return res.status(403).json({ error: 'Forbidden: creators:read required.' });
    }

    const result = await opsStore!.listVerificationQueue({
      actorStaffId: auth.account.id,
      actorRole: auth.account.primaryRole,
      ...parsed.data,
    });
    return res.json(result);
  });

  app.post('/internal/ops/verification/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'dashboard:read');
    if (!auth) return;

    const parsed = z.object({ caseId: z.string().min(1).max(160) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'caseId is required.' });
    }

    const caseId = parsed.data.caseId;
    if (caseId.startsWith('brand:') && !hasPermission(auth.account.primaryRole, 'brands:read')) {
      return res.status(403).json({ error: 'Forbidden: brands:read required.' });
    }
    if (caseId.startsWith('creator:') && !hasPermission(auth.account.primaryRole, 'creators:read')) {
      return res.status(403).json({ error: 'Forbidden: creators:read required.' });
    }

    const detail = await opsStore!.getVerificationCaseDetail(caseId, auth.account.primaryRole);
    if (!detail) {
      return res.status(404).json({ error: 'Verification case not found.' });
    }
    return res.json(detail);
  });

  app.post('/internal/ops/verification/action', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'dashboard:read');
    if (!auth) return;

    const parsed = z
      .object({
        caseId: z.string().min(1).max(160),
        action: z.enum([
          'CLAIM',
          'ASSIGN',
          'REQUEST_EVIDENCE',
          'APPROVE',
          'REJECT',
          'ESCALATE',
          'ADD_NOTE',
        ]),
        assignToStaffId: z.string().min(1).max(120).optional(),
        reason: z.string().max(1000).optional(),
        note: z.string().max(2000).optional(),
        expectedVersion: z.number().int().min(1).optional(),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid verification action payload.' });
    }

    if (
      parsed.data.action === 'ASSIGN' &&
      !['SUPER_ADMIN', 'PLATFORM_ADMIN', 'VERIFICATION_LEAD'].includes(auth.account.primaryRole)
    ) {
      return res.status(403).json({ error: 'Forbidden: only leads/admins may assign cases to others.' });
    }

    const result = await opsStore!.applyVerificationCaseAction({
      ...parsed.data,
      actorStaffId: auth.account.id,
      actorName: auth.account.displayName,
      actorRole: auth.account.primaryRole,
    });

    if (!result.ok) {
      const statusCode =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'STALE_STATE'
          ? 409
          : result.code === 'FORBIDDEN' || result.code === 'SECOND_REVIEW_SAME_ACTOR'
          ? 403
          : 400;
      return res.status(statusCode).json({
        errorCode: result.code.toLowerCase(),
        error: result.detail,
        latest: 'latest' in result ? result.latest : undefined,
      });
    }

    return res.json(result.detail);
  });

  app.post('/internal/ops/bookings', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'bookings:read');
    if (!auth) return;

    const parsed = z
      .object({
        q: z.string().max(120).optional(),
        status: z.string().max(60).optional(),
        brandId: z.string().max(120).optional(),
        creatorId: z.string().max(120).optional(),
        dateFrom: z.string().max(40).optional(),
        dateTo: z.string().max(40).optional(),
        sort: z.enum(['updated_desc', 'updated_asc']).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid bookings query.' });
    }

    const result = await opsStore!.listBookings(parsed.data);
    return res.json(result);
  });

  app.post('/internal/ops/bookings/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'bookings:read');
    if (!auth) return;

    const parsed = z.object({ bookingId: z.string().min(1).max(160) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'bookingId is required.' });
    }

    const detail = await opsStore!.getBookingDetail(parsed.data.bookingId);
    if (!detail) {
      return res.status(404).json({ error: 'Booking not found.' });
    }
    return res.json(detail);
  });

  app.post('/internal/ops/bookings/action', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'bookings:write');
    if (!auth) return;

    const parsed = z
      .object({
        bookingId: z.string().min(1).max(160),
        action: z.enum(['ADD_NOTE', 'ESCALATE_SUPPORT', 'ESCALATE_FINANCE']),
        reason: z.string().min(5).max(1000),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid bookingId, action, and reason (min 5 chars) are required.' });
    }

    const result = await opsStore!.recordBookingAdminAction({
      ...parsed.data,
      actorStaffId: auth.account.id,
    });
    if (!result.ok) {
      return res.status(404).json({ error: 'Booking not found.' });
    }
    return res.json({ ok: true });
  });

  app.post('/internal/ops/finance/payments', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:read');
    if (!auth) return;

    const parsed = z
      .object({
        q: z.string().max(120).optional(),
        status: z.string().max(60).optional(),
        fundsProtectionStatus: z.string().max(60).optional(),
        mode: z.enum(['test', 'live']).optional(),
        dateFrom: z.string().max(40).optional(),
        dateTo: z.string().max(40).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});

    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid payments query.' });
    }
    return res.json(await opsStore!.listPayments(parsed.data));
  });

  app.post('/internal/ops/finance/payments/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:read');
    if (!auth) return;

    const parsed = z.object({ paymentId: z.string().min(1).max(160) }).safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'paymentId is required.' });
    }
    const detail = await opsStore!.getPaymentDetail(parsed.data.paymentId);
    if (!detail) {
      return res.status(404).json({ error: 'Payment record not found.' });
    }
    return res.json(detail);
  });

  app.post('/internal/ops/finance/ledger', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:read');
    if (!auth) return;

    const parsed = z
      .object({
        q: z.string().max(120).optional(),
        bookingId: z.string().max(160).optional(),
        accountCode: z.string().max(60).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid ledger query.' });
    }
    return res.json(await opsStore!.listLedgerEntries(parsed.data));
  });

  app.post('/internal/ops/finance/reconciliation', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:read');
    if (!auth) return;

    const parsed = z
      .object({
        status: z.string().max(40).optional(),
        exceptionType: z.string().max(80).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid reconciliation query.' });
    }
    return res.json(await opsStore!.listReconciliationItems(parsed.data));
  });

  app.post('/internal/ops/finance/reconciliation/action', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:reconcile');
    if (!auth) return;

    const parsed = z
      .object({
        itemId: z.string().min(1).max(160),
        action: z.enum(['RECHECK', 'ACKNOWLEDGE', 'RESOLVE']),
        reason: z.string().min(5).max(1000),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid itemId, action, and reason (min 5 chars) required.' });
    }
    const result = await opsStore!.applyReconciliationAction({
      ...parsed.data,
      actorStaffId: auth.account.id,
    });
    if (!result.ok) {
      return res.status(404).json({ error: 'Reconciliation item not found.' });
    }
    return res.json(result.item);
  });

  app.post('/internal/ops/finance/receipts', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:read');
    if (!auth) return;

    const parsed = z
      .object({
        q: z.string().max(120).optional(),
        mode: z.enum(['test', 'live']).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid receipts query.' });
    }
    return res.json(await opsStore!.listReceipts(parsed.data));
  });

  app.post('/internal/ops/finance/approvals', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:read');
    if (!auth) return;

    const parsed = z
      .object({
        status: z.string().max(40).optional(),
        actionType: z.string().max(40).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid approvals query.' });
    }
    return res.json(await opsStore!.listFinanceApprovals(parsed.data));
  });

  app.post('/internal/ops/finance/approvals/decide', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'finance:approve', true);
    if (!auth) return;

    const parsed = z
      .object({
        requestId: z.string().min(1).max(160),
        decision: z.enum(['APPROVE', 'REJECT']),
        reason: z.string().min(5).max(1000),
        expectedVersion: z.number().int().min(1),
        expectedAmountPaise: z.string().min(1).max(40),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Valid decision payload required.' });
    }

    const result = await opsStore!.applyFinanceApprovalDecision({
      ...parsed.data,
      actorStaffId: auth.account.id,
    });
    if (!result.ok) {
      const statusCode =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'MAKER_CHECKER_VIOLATION'
          ? 403
          : result.code === 'STALE_STATE'
          ? 409
          : 422;
      return res.status(statusCode).json({
        errorCode: result.code.toLowerCase(),
        error: result.detail,
        latest: result.latest,
      });
    }
    return res.json(result.request);
  });

  app.post('/internal/ops/disputes', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'disputes:read');
    if (!auth) return;

    const parsed = z
      .object({
        q: z.string().max(120).optional(),
        status: z.string().max(40).optional(),
        category: z.string().max(60).optional(),
        assignee: z.string().max(120).optional(),
        bookingId: z.string().max(120).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid disputes query.' });
    }
    return res.json(await opsStore!.listDisputes(parsed.data));
  });

  app.post('/internal/ops/disputes/open', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'disputes:propose');
    if (!auth) return;

    const parsed = z
      .object({
        bookingId: z.string().min(1).max(120),
        category: z.string().min(2).max(60),
        reason: z.string().min(3).max(200),
        description: z.string().min(5).max(2000),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid dispute creation payload.' });
    }

    const result = await opsStore!.openDisputeFromBooking({
      ...parsed.data,
      actorStaffId: auth.account.id,
      actorName: auth.account.displayName,
    });
    if (!result.ok) {
      return res.status(404).json({ error: result.detail });
    }
    return res.status(201).json(result.dispute);
  });

  app.post('/internal/ops/disputes/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'disputes:read');
    if (!auth) return;

    const parsed = z
      .object({ disputeId: z.string().min(1).max(120) })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'disputeId required.' });
    }

    const detail = await opsStore!.getDisputeDetail(parsed.data.disputeId);
    if (!detail) return res.status(404).json({ error: 'Dispute not found.' });
    return res.json(detail);
  });

  app.post('/internal/ops/disputes/action', requireInternalSecret, async (req, res) => {
    const parsed = z
      .object({
        disputeId: z.string().min(1).max(120),
        action: z.enum([
          'CLAIM',
          'ASSIGN',
          'REQUEST_EVIDENCE',
          'ADD_NOTE',
          'ESCALATE',
          'PROPOSE_DECISION',
          'APPROVE_DECISION',
          'REJECT_PROPOSAL',
        ]),
        assignToStaffId: z.string().max(120).optional(),
        proposedOutcome: z
          .enum(['RESOLVED_RELEASE', 'RESOLVED_REFUND', 'RESOLVED_PARTIAL_REFUND', 'DISMISSED'])
          .optional(),
        proposedAmountPaise: z.string().max(40).optional(),
        reason: z.string().max(1000).optional(),
        note: z.string().max(1000).optional(),
        expectedVersion: z.number().int().min(1).optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid dispute action payload.' });
    }

    const isApprovalAction =
      parsed.data.action === 'APPROVE_DECISION' || parsed.data.action === 'REJECT_PROPOSAL';
    const requiresStepUp =
      isApprovalAction || parsed.data.action === 'PROPOSE_DECISION';
    const permission = isApprovalAction ? 'disputes:approve' : 'disputes:propose';

    const auth = await requireOpsAuth(req, res, permission, requiresStepUp);
    if (!auth) return;

    const result = await opsStore!.applyDisputeAction({
      ...parsed.data,
      actorStaffId: auth.account.id,
      actorName: auth.account.displayName,
    });
    if (!result.ok) {
      const statusCode =
        result.code === 'NOT_FOUND'
          ? 404
          : result.code === 'MAKER_CHECKER_VIOLATION'
          ? 403
          : result.code === 'STALE_STATE'
          ? 409
          : 400;
      return res.status(statusCode).json({
        errorCode: result.code.toLowerCase(),
        error: result.detail,
        latest: result.latest,
      });
    }
    return res.json(result.dispute);
  });

  app.post('/internal/ops/support/tickets', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'support:read');
    if (!auth) return;

    const parsed = z
      .object({
        view: z.enum(['all', 'assigned', 'unassigned']).optional(),
        status: z.string().max(40).optional(),
        q: z.string().max(120).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(20),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid support tickets query.' });
    }
    return res.json(
      await opsStore!.listSupportTickets({
        ...parsed.data,
        actorStaffId: auth.account.id,
      })
    );
  });

  app.post('/internal/ops/support/tickets/detail', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'support:read');
    if (!auth) return;

    const parsed = z
      .object({ ticketId: z.string().min(1).max(120) })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'ticketId required.' });
    }
    const detail = await opsStore!.getSupportTicketDetail(parsed.data.ticketId);
    if (!detail) return res.status(404).json({ error: 'Support ticket not found.' });
    return res.json(detail);
  });

  app.post('/internal/ops/support/tickets/action', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'support:write');
    if (!auth) return;

    const parsed = z
      .object({
        ticketId: z.string().min(1).max(120),
        action: z.enum(['CLAIM', 'ASSIGN', 'ADD_NOTE', 'REPLY', 'RETRY_REPLY', 'ESCALATE', 'RESOLVE', 'REOPEN']),
        assignToStaffId: z.string().max(120).optional(),
        reason: z.string().max(1000).optional(),
        note: z.string().max(1000).optional(),
        replyText: z.string().max(2000).optional(),
        clientReplyId: z.string().max(120).optional(),
        replyId: z.string().max(120).optional(),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid support ticket action payload.' });
    }

    const result = await opsStore!.applySupportTicketAction({
      ...parsed.data,
      actorStaffId: auth.account.id,
      actorName: auth.account.displayName,
      emailSender,
    });
    if (!result.ok) {
      const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
      return res.status(statusCode).json({ error: result.detail });
    }
    return res.json(result.ticket);
  });

  app.post('/internal/ops/audit', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'audit:read');
    if (!auth) return;

    const parsed = z
      .object({
        actorStaffId: z.string().max(120).optional(),
        action: z.string().max(120).optional(),
        targetType: z.string().max(80).optional(),
        targetId: z.string().max(160).optional(),
        outcome: z.string().max(40).optional(),
        dateFrom: z.string().max(40).optional(),
        dateTo: z.string().max(40).optional(),
        page: z.number().int().min(1).default(1),
        limit: z.number().int().min(1).max(50).default(25),
      })
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid audit query.' });
    }

    return res.json(
      await opsStore!.listAuditLogs({
        ...parsed.data,
        actorRole: auth.account.primaryRole,
      })
    );
  });

  app.post('/internal/ops/system/health', requireInternalSecret, async (req, res) => {
    const auth = await requireOpsAuth(req, res, 'security:read');
    if (!auth) return;
    return res.json(await opsStore!.getSystemHealth());
  });

  return app;
}

async function bootstrap() {
  const config = loadConfig();
  let store: StaffStore;
  let opsStore: OpsStore | undefined;
  let dbConnected = true;

  if (config.mongodbUri) {
    const client = new MongoClient(config.mongodbUri);
    await client.connect();
    const mongoStore = new MongoStaffStore(client.db(config.mongodbDbName));
    await mongoStore.ensureIndexes();
    store = mongoStore;
    opsStore = new MongoOpsStore(client, { adminDbName: config.mongodbDbName });
  } else if (config.nodeEnv === 'production') {
    throw new Error('MONGODB_URI is required in production for admin-api.');
  } else {
    const mem = new MemoryStaffStore();
    store = mem;
    opsStore = new MemoryOpsStore(mem);
    dbConnected = false;
    console.warn('[admin-api] Running with in-memory StaffStore (dev only).');
  }

  const activeStaffCount = await store.countActiveStaff();
  assertIdentityModeAllowed(config.identityMode, {
    liveMoneyMode: config.liveMoneyMode,
    activeStaffCount,
  });

  const app = createAdminApp(config, { store, opsStore, dbConnected });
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
