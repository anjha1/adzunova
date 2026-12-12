import 'dotenv/config';
import { z } from 'zod';

export type AdminIdentityMode = 'allowlist_sub' | 'workspace_domain';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  ADMIN_API_PORT: z.coerce.number().int().positive().default(4102),
  DATABASE_URL: z.string().optional(),
  MONGODB_URI: z.string().optional(),
  ADMIN_MONGODB_DB_NAME: z.string().min(1).default('adzunova_admin'),
  ADMIN_ORIGIN: z.string().url().default('http://localhost:3001'),
  ADMIN_IDENTITY_MODE: z.enum(['allowlist_sub', 'workspace_domain']).default('allowlist_sub'),
  ADMIN_ALLOWED_GOOGLE_DOMAIN: z.string().min(1).default('adzunova.tech'),
  ADMIN_ALLOWLIST_GOOGLE_SUBS: z.string().default(''),
  LIVE_MONEY_MODE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  ADMIN_GOOGLE_CLIENT_ID: z.string().optional(),
  ADMIN_GOOGLE_CLIENT_SECRET: z.string().optional(),
  ADMIN_SESSION_SECRET: z.string().optional(),
  ADMIN_INTERNAL_API_SECRET: z.string().optional(),
  ADMIN_WEBAUTHN_RP_ID: z.string().min(1).default('localhost'),
  ADMIN_WEBAUTHN_ORIGIN: z.string().url().default('http://localhost:3001'),
  ADMIN_SESSION_IDLE_MINUTES: z.coerce.number().int().positive().default(15),
  ADMIN_SESSION_ABSOLUTE_HOURS: z.coerce.number().int().positive().default(8),
  ADMIN_MAX_CONCURRENT_SESSIONS: z.coerce.number().int().positive().default(2),
});

export interface AdminApiConfig {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  databaseUrl?: string;
  mongodbUri?: string;
  mongodbDbName: string;
  adminOrigin: string;
  identityMode: AdminIdentityMode;
  allowedGoogleDomain: string;
  allowlistedGoogleSubs: string[];
  liveMoneyMode: boolean;
  googleClientId?: string;
  googleClientSecret?: string;
  sessionSecret: string;
  internalApiSecret: string;
  webauthnRpId: string;
  webauthnOrigin: string;
  sessionIdleMs: number;
  sessionAbsoluteMs: number;
  maxConcurrentSessions: number;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AdminApiConfig {
  const parsed = envSchema.parse(env);
  const subs = parsed.ADMIN_ALLOWLIST_GOOGLE_SUBS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

  const sessionSecret = parsed.ADMIN_SESSION_SECRET?.trim() || '';
  const internalApiSecret = parsed.ADMIN_INTERNAL_API_SECRET?.trim() || '';

  if (parsed.NODE_ENV === 'production') {
    if (sessionSecret.length < 32) {
      throw new Error('ADMIN_SESSION_SECRET (min 32 chars) is required in production.');
    }
    if (internalApiSecret.length < 32) {
      throw new Error('ADMIN_INTERNAL_API_SECRET (min 32 chars) is required in production.');
    }
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.ADMIN_API_PORT,
    databaseUrl: parsed.DATABASE_URL?.trim() || undefined,
    mongodbUri: parsed.MONGODB_URI?.trim() || undefined,
    mongodbDbName: parsed.ADMIN_MONGODB_DB_NAME.trim(),
    adminOrigin: parsed.ADMIN_ORIGIN,
    identityMode: parsed.ADMIN_IDENTITY_MODE,
    allowedGoogleDomain: parsed.ADMIN_ALLOWED_GOOGLE_DOMAIN.toLowerCase(),
    allowlistedGoogleSubs: subs,
    liveMoneyMode: parsed.LIVE_MONEY_MODE,
    googleClientId: parsed.ADMIN_GOOGLE_CLIENT_ID?.trim() || undefined,
    googleClientSecret: parsed.ADMIN_GOOGLE_CLIENT_SECRET?.trim() || undefined,
    sessionSecret: sessionSecret || 'dev-only-admin-session-secret-change-in-prod-32ch',
    internalApiSecret: internalApiSecret || 'dev-only-admin-internal-secret-change-in-prod-32c',
    webauthnRpId: parsed.ADMIN_WEBAUTHN_RP_ID,
    webauthnOrigin: parsed.ADMIN_WEBAUTHN_ORIGIN,
    sessionIdleMs: parsed.ADMIN_SESSION_IDLE_MINUTES * 60 * 1000,
    sessionAbsoluteMs: parsed.ADMIN_SESSION_ABSOLUTE_HOURS * 60 * 60 * 1000,
    maxConcurrentSessions: parsed.ADMIN_MAX_CONCURRENT_SESSIONS,
  };
}

export function assertIdentityModeAllowed(
  mode: AdminIdentityMode,
  opts: { liveMoneyMode: boolean; activeStaffCount: number }
): void {
  if (mode === 'allowlist_sub') {
    if (opts.liveMoneyMode) {
      throw new Error(
        'STARTUP_GUARD_FAILED: ADMIN_IDENTITY_MODE=allowlist_sub is forbidden when LIVE_MONEY_MODE=true. Switch to workspace_domain.'
      );
    }
    if (opts.activeStaffCount > 1) {
      throw new Error(
        'STARTUP_GUARD_FAILED: ADMIN_IDENTITY_MODE=allowlist_sub is forbidden when more than one active staff account exists. Switch to workspace_domain.'
      );
    }
  }
}
