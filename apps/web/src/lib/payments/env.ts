import { z } from 'zod';
import { AppProblemError } from '@adzunova/problem-details';

export const RazorpayModeSchema = z.enum(['off', 'test', 'live_probe', 'live']);
export type RazorpayMode = z.infer<typeof RazorpayModeSchema>;

export const ESignProviderSchema = z.enum(['off', 'first_party', 'leegality', 'digio', 'docusign']);
export type ESignProvider = z.infer<typeof ESignProviderSchema>;

export const PayoutProviderSchema = z.enum(['off', 'razorpayx']);
export type PayoutProvider = z.infer<typeof PayoutProviderSchema>;

export const KycProviderSchema = z.enum(['off', 'setu', 'cashfree', 'karza']);
export type KycProvider = z.infer<typeof KycProviderSchema>;

const PaymentsEnvSchema = z.object({
  MONGODB_URI: z.string().min(1).optional(),
  PAYMENTS_MONGODB_DB_NAME: z.string().min(1).default('adzunova_payments'),
  REDIS_URL: z.string().min(1).optional(),
  FEATURE_BOOKINGS: z.enum(['true', 'false']).default('false'),
  FEATURE_PAYMENTS: z.enum(['true', 'false']).default('false'),
  RAZORPAY_MODE: RazorpayModeSchema.default('off'),
  RAZORPAY_LIVE_PROBE_APPROVED: z.enum(['true', 'false']).default('false'),
  RAZORPAY_LIVE_PROBE_DAILY_CAP: z.coerce.number().int().min(1).max(100).default(20),
  RAZORPAY_KEY_ID: z.string().min(1).optional(),
  RAZORPAY_KEY_SECRET: z.string().min(1).optional(),
  RAZORPAY_API_KEY: z.string().min(1).optional(),
  RAZORPAY_API_SECRET: z.string().min(1).optional(),
  NEXT_PUBLIC_RAZORPAY_KEY_ID: z.string().min(1).optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(1).optional(),
  PAYOUT_PROVIDER: PayoutProviderSchema.default('off'),
  RAZORPAYX_KEY_ID: z.string().min(1).optional(),
  RAZORPAYX_KEY_SECRET: z.string().min(1).optional(),
  RAZORPAYX_ACCOUNT_NUMBER: z.string().min(1).optional(),
  RAZORPAYX_WEBHOOK_SECRET: z.string().min(1).optional(),
  KYC_PROVIDER: KycProviderSchema.default('off'),
  KYC_PROVIDER_API_KEY: z.string().min(1).optional(),
  BANK_COOLING_OFF_HOURS: z.coerce.number().int().min(0).max(168).default(24),
  FIRST_PAYOUT_HOLD_HOURS: z.coerce.number().int().min(0).max(720).default(168),
  ESIGN_PROVIDER: ESignProviderSchema.default('off'),
  ESIGN_API_KEY: z.string().min(1).optional(),
  ESIGN_WEBHOOK_SECRET: z.string().min(1).optional(),
  ESIGN_BASE_URL: z.string().url().optional(),
  ESIGN_WORKFLOW_ID: z.string().min(1).optional(),
  APP_BASE_URL: z.string().url().optional(),
  AGREEMENT_SIGN_WINDOW_HOURS: z.coerce.number().int().min(1).max(720).default(120),
});

export interface ValidatedPaymentsEnv {
  dbConfigured: boolean;
  paymentsDbName: string;
  redisConfigured: boolean;
  featureBookings: boolean;
  featurePayments: boolean;
  razorpayMode: RazorpayMode;
  liveProbeApproved: boolean;
  liveProbeDailyCap: number;
  razorpayConfigured: boolean;
  razorpayWebhookConfigured: boolean;
  razorpayPublicKeyId: string | null;
  publicKeyMatchesServerKey: boolean;
  isLiveKey: boolean;
  esignProvider: ESignProvider;
  esignConfigured: boolean;
  esignDiagnosticReason: string | null;
  esignBaseUrl: string | null;
  esignWorkflowId: string | null;
  appBaseUrl: string;
  agreementSignWindowHours: number;
  payoutProvider: PayoutProvider;
  payoutConfigured: boolean;
  razorpayxWebhookConfigured: boolean;
  kycProvider: KycProvider;
  kycConfigured: boolean;
  bankCoolingOffHours: number;
  firstPayoutHoldHours: number;
  // Never expose raw key/secret in public status objects
  getESignCredentials(): {
    provider: Exclude<ESignProvider, 'off' | 'first_party'>;
    apiKey: string;
    webhookSecret: string;
    baseUrl: string;
    workflowId?: string;
  } | null;
  getRazorpayCredentials(): { keyId: string; keySecret: string; webhookSecret?: string } | null;
  getRazorpayXCredentials(): {
    keyId: string;
    keySecret: string;
    accountNumber: string;
    webhookSecret?: string;
  } | null;
}

export function loadPaymentsEnv(
  rawEnv: Record<string, string | undefined> = process.env,
  opts: { hasLiveMoneyApprovalRecord?: boolean } = {}
): ValidatedPaymentsEnv {
  const normBoolOrEnum = (v: string | undefined) => {
    const t = v?.trim().toLowerCase();
    return t || undefined;
  };
  const normTrim = (v: string | undefined) => {
    const t = v?.trim();
    return t || undefined;
  };

  const parsed = PaymentsEnvSchema.safeParse({
    MONGODB_URI: normTrim(rawEnv.MONGODB_URI),
    PAYMENTS_MONGODB_DB_NAME: normTrim(rawEnv.PAYMENTS_MONGODB_DB_NAME),
    REDIS_URL: normTrim(rawEnv.REDIS_URL),
    FEATURE_BOOKINGS: normBoolOrEnum(rawEnv.FEATURE_BOOKINGS),
    FEATURE_PAYMENTS: normBoolOrEnum(rawEnv.FEATURE_PAYMENTS),
    RAZORPAY_MODE: normBoolOrEnum(rawEnv.RAZORPAY_MODE),
    RAZORPAY_LIVE_PROBE_APPROVED: normBoolOrEnum(rawEnv.RAZORPAY_LIVE_PROBE_APPROVED),
    RAZORPAY_LIVE_PROBE_DAILY_CAP: normTrim(rawEnv.RAZORPAY_LIVE_PROBE_DAILY_CAP),
    RAZORPAY_KEY_ID: normTrim(rawEnv.RAZORPAY_KEY_ID),
    RAZORPAY_KEY_SECRET: normTrim(rawEnv.RAZORPAY_KEY_SECRET),
    RAZORPAY_API_KEY: normTrim(rawEnv.RAZORPAY_API_KEY),
    RAZORPAY_API_SECRET: normTrim(rawEnv.RAZORPAY_API_SECRET),
    NEXT_PUBLIC_RAZORPAY_KEY_ID: normTrim(rawEnv.NEXT_PUBLIC_RAZORPAY_KEY_ID),
    RAZORPAY_WEBHOOK_SECRET: normTrim(rawEnv.RAZORPAY_WEBHOOK_SECRET),
    PAYOUT_PROVIDER: normBoolOrEnum(rawEnv.PAYOUT_PROVIDER),
    RAZORPAYX_KEY_ID: normTrim(rawEnv.RAZORPAYX_KEY_ID),
    RAZORPAYX_KEY_SECRET: normTrim(rawEnv.RAZORPAYX_KEY_SECRET),
    RAZORPAYX_ACCOUNT_NUMBER: normTrim(rawEnv.RAZORPAYX_ACCOUNT_NUMBER),
    RAZORPAYX_WEBHOOK_SECRET: normTrim(rawEnv.RAZORPAYX_WEBHOOK_SECRET),
    KYC_PROVIDER: normBoolOrEnum(rawEnv.KYC_PROVIDER),
    KYC_PROVIDER_API_KEY: normTrim(rawEnv.KYC_PROVIDER_API_KEY),
    BANK_COOLING_OFF_HOURS: normTrim(rawEnv.BANK_COOLING_OFF_HOURS),
    FIRST_PAYOUT_HOLD_HOURS: normTrim(rawEnv.FIRST_PAYOUT_HOLD_HOURS),
    ESIGN_PROVIDER: normBoolOrEnum(rawEnv.ESIGN_PROVIDER),
    ESIGN_API_KEY: normTrim(rawEnv.ESIGN_API_KEY),
    ESIGN_WEBHOOK_SECRET: normTrim(rawEnv.ESIGN_WEBHOOK_SECRET),
    ESIGN_BASE_URL: normTrim(rawEnv.ESIGN_BASE_URL),
    ESIGN_WORKFLOW_ID: normTrim(rawEnv.ESIGN_WORKFLOW_ID),
    APP_BASE_URL: normTrim(rawEnv.APP_BASE_URL),
    AGREEMENT_SIGN_WINDOW_HOURS: normTrim(rawEnv.AGREEMENT_SIGN_WINDOW_HOURS),
  });

  if (!parsed.success) {
    throw new AppProblemError({
      status: 500,
      code: 'PAYMENTS_ENV_INVALID',
      title: 'Payments Configuration Invalid',
      detail: 'Payments environment configuration failed validation',
    });
  }

  const data = parsed.data;
  const keyId = data.RAZORPAY_KEY_ID || data.RAZORPAY_API_KEY;
  const keySecret = data.RAZORPAY_KEY_SECRET || data.RAZORPAY_API_SECRET;
  const isLiveKey = Boolean(keyId && keyId.startsWith('rzp_live_'));
  const featurePayments = data.FEATURE_PAYMENTS === 'true';
  const liveProbeApproved = data.RAZORPAY_LIVE_PROBE_APPROVED === 'true';

  if (isLiveKey) {
    if (data.RAZORPAY_MODE === 'live_probe') {
      if (!liveProbeApproved) {
        throw new AppProblemError({
          status: 403,
          code: 'RAZORPAY_LIVE_KEY_REFUSED',
          title: 'Live Razorpay Key Refused',
          detail: 'rzp_live_ key requires RAZORPAY_LIVE_PROBE_APPROVED=true in live_probe mode',
        });
      }
      if (featurePayments) {
        throw new AppProblemError({
          status: 403,
          code: 'LIVE_PROBE_FEATURE_PAYMENTS_FORBIDDEN',
          title: 'FEATURE_PAYMENTS Forbidden in live_probe',
          detail: 'FEATURE_PAYMENTS must remain false while RAZORPAY_MODE=live_probe',
        });
      }
    } else if (data.RAZORPAY_MODE === 'live') {
      if (!opts.hasLiveMoneyApprovalRecord) {
        throw new AppProblemError({
          status: 403,
          code: 'RAZORPAY_LIVE_KEY_REFUSED',
          title: 'Live Razorpay Key Refused',
          detail: 'rzp_live_ key in live mode requires an audited owner-approval record',
        });
      }
    } else {
      throw new AppProblemError({
        status: 403,
        code: 'RAZORPAY_LIVE_KEY_REFUSED',
        title: 'Live Razorpay Key Refused',
        detail: `rzp_live_ key is refused when RAZORPAY_MODE=${data.RAZORPAY_MODE}`,
      });
    }
  }

  const razorpayConfigured = Boolean(keyId && keySecret);
  const razorpayWebhookConfigured = Boolean(data.RAZORPAY_WEBHOOK_SECRET);
  const publicKeyMatchesServerKey =
    !data.NEXT_PUBLIC_RAZORPAY_KEY_ID || !keyId || data.NEXT_PUBLIC_RAZORPAY_KEY_ID === keyId;
  const razorpayPublicKeyId =
    data.NEXT_PUBLIC_RAZORPAY_KEY_ID ||
    (keyId && (keyId.startsWith('rzp_test_') || data.RAZORPAY_MODE === 'live') ? keyId : null);
  const DEFAULT_ESIGN_SANDBOX_URLS: Record<Exclude<ESignProvider, 'off' | 'first_party'>, string> = {
    leegality: 'https://sandbox.leegality.com/api/v3.0',
    digio: 'https://ext.digio.in:444/v2/client',
    docusign: 'https://demo.docusign.net/restapi/v2.1',
  };
  const esignConfigured =
    data.ESIGN_PROVIDER === 'first_party' ||
    (data.ESIGN_PROVIDER !== 'off' &&
      Boolean(data.ESIGN_API_KEY && data.ESIGN_WEBHOOK_SECRET));
  let esignDiagnosticReason: string | null = null;
  if (data.ESIGN_PROVIDER === 'off') {
    esignDiagnosticReason = 'E-sign provider is disabled (ESIGN_PROVIDER=off).';
  } else if (data.ESIGN_PROVIDER === 'first_party') {
    esignDiagnosticReason = null;
  } else if (!data.ESIGN_API_KEY) {
    esignDiagnosticReason = `E-sign API key (ESIGN_API_KEY) is missing for provider "${data.ESIGN_PROVIDER}".`;
  } else if (!data.ESIGN_WEBHOOK_SECRET) {
    esignDiagnosticReason = `E-sign webhook secret (ESIGN_WEBHOOK_SECRET) is missing for provider "${data.ESIGN_PROVIDER}".`;
  }
  const esignBaseUrl =
    data.ESIGN_PROVIDER !== 'off' && data.ESIGN_PROVIDER !== 'first_party'
      ? data.ESIGN_BASE_URL || DEFAULT_ESIGN_SANDBOX_URLS[data.ESIGN_PROVIDER]
      : null;
  const appBaseUrl = (data.APP_BASE_URL || 'https://adzunova.tech').replace(/\/+$/, '');
  const payoutConfigured =
    data.PAYOUT_PROVIDER === 'razorpayx' &&
    Boolean(data.RAZORPAYX_KEY_ID && data.RAZORPAYX_KEY_SECRET && data.RAZORPAYX_ACCOUNT_NUMBER);
  const razorpayxWebhookConfigured = Boolean(data.RAZORPAYX_WEBHOOK_SECRET);
  const kycConfigured =
    data.KYC_PROVIDER !== 'off' && Boolean(data.KYC_PROVIDER_API_KEY);

  return {
    dbConfigured: Boolean(data.MONGODB_URI),
    paymentsDbName: data.PAYMENTS_MONGODB_DB_NAME,
    redisConfigured: Boolean(data.REDIS_URL),
    featureBookings: data.FEATURE_BOOKINGS === 'true',
    featurePayments,
    razorpayMode: data.RAZORPAY_MODE,
    liveProbeApproved,
    liveProbeDailyCap: data.RAZORPAY_LIVE_PROBE_DAILY_CAP,
    razorpayConfigured,
    razorpayWebhookConfigured,
    razorpayPublicKeyId,
    publicKeyMatchesServerKey,
    isLiveKey,
    esignProvider: data.ESIGN_PROVIDER,
    esignConfigured,
    esignDiagnosticReason,
    esignBaseUrl,
    esignWorkflowId: data.ESIGN_WORKFLOW_ID ?? null,
    appBaseUrl,
    agreementSignWindowHours: data.AGREEMENT_SIGN_WINDOW_HOURS,
    payoutProvider: data.PAYOUT_PROVIDER,
    payoutConfigured,
    razorpayxWebhookConfigured,
    kycProvider: data.KYC_PROVIDER,
    kycConfigured,
    bankCoolingOffHours: data.BANK_COOLING_OFF_HOURS,
    firstPayoutHoldHours: data.FIRST_PAYOUT_HOLD_HOURS,
    getESignCredentials() {
      if (
        data.ESIGN_PROVIDER === 'off' ||
        data.ESIGN_PROVIDER === 'first_party' ||
        !data.ESIGN_API_KEY ||
        !data.ESIGN_WEBHOOK_SECRET ||
        !esignBaseUrl
      ) {
        return null;
      }
      return {
        provider: data.ESIGN_PROVIDER,
        apiKey: data.ESIGN_API_KEY,
        webhookSecret: data.ESIGN_WEBHOOK_SECRET,
        baseUrl: esignBaseUrl.replace(/\/+$/, ''),
        workflowId: data.ESIGN_WORKFLOW_ID,
      };
    },
    getRazorpayCredentials() {
      if (!keyId || !keySecret) return null;
      return {
        keyId,
        keySecret,
        webhookSecret: data.RAZORPAY_WEBHOOK_SECRET,
      };
    },
    getRazorpayXCredentials() {
      if (
        data.PAYOUT_PROVIDER !== 'razorpayx' ||
        !data.RAZORPAYX_KEY_ID ||
        !data.RAZORPAYX_KEY_SECRET ||
        !data.RAZORPAYX_ACCOUNT_NUMBER
      ) {
        return null;
      }
      return {
        keyId: data.RAZORPAYX_KEY_ID,
        keySecret: data.RAZORPAYX_KEY_SECRET,
        accountNumber: data.RAZORPAYX_ACCOUNT_NUMBER,
        webhookSecret: data.RAZORPAYX_WEBHOOK_SECRET,
      };
    },
  };
}
