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
  const parsed = PaymentsEnvSchema.safeParse({
    MONGODB_URI: rawEnv.MONGODB_URI || undefined,
    PAYMENTS_MONGODB_DB_NAME: rawEnv.PAYMENTS_MONGODB_DB_NAME || undefined,
    REDIS_URL: rawEnv.REDIS_URL || undefined,
    FEATURE_BOOKINGS: rawEnv.FEATURE_BOOKINGS || undefined,
    FEATURE_PAYMENTS: rawEnv.FEATURE_PAYMENTS || undefined,
    RAZORPAY_MODE: rawEnv.RAZORPAY_MODE || undefined,
    RAZORPAY_LIVE_PROBE_APPROVED: rawEnv.RAZORPAY_LIVE_PROBE_APPROVED || undefined,
    RAZORPAY_LIVE_PROBE_DAILY_CAP: rawEnv.RAZORPAY_LIVE_PROBE_DAILY_CAP || undefined,
    RAZORPAY_KEY_ID: rawEnv.RAZORPAY_KEY_ID || undefined,
    RAZORPAY_KEY_SECRET: rawEnv.RAZORPAY_KEY_SECRET || undefined,
    RAZORPAY_API_KEY: rawEnv.RAZORPAY_API_KEY || undefined,
    RAZORPAY_API_SECRET: rawEnv.RAZORPAY_API_SECRET || undefined,
    NEXT_PUBLIC_RAZORPAY_KEY_ID: rawEnv.NEXT_PUBLIC_RAZORPAY_KEY_ID || undefined,
    RAZORPAY_WEBHOOK_SECRET: rawEnv.RAZORPAY_WEBHOOK_SECRET || undefined,
    PAYOUT_PROVIDER: rawEnv.PAYOUT_PROVIDER || undefined,
    RAZORPAYX_KEY_ID: rawEnv.RAZORPAYX_KEY_ID || undefined,
    RAZORPAYX_KEY_SECRET: rawEnv.RAZORPAYX_KEY_SECRET || undefined,
    RAZORPAYX_ACCOUNT_NUMBER: rawEnv.RAZORPAYX_ACCOUNT_NUMBER || undefined,
    RAZORPAYX_WEBHOOK_SECRET: rawEnv.RAZORPAYX_WEBHOOK_SECRET || undefined,
    KYC_PROVIDER: rawEnv.KYC_PROVIDER || undefined,
    KYC_PROVIDER_API_KEY: rawEnv.KYC_PROVIDER_API_KEY || undefined,
    BANK_COOLING_OFF_HOURS: rawEnv.BANK_COOLING_OFF_HOURS || undefined,
    FIRST_PAYOUT_HOLD_HOURS: rawEnv.FIRST_PAYOUT_HOLD_HOURS || undefined,
    ESIGN_PROVIDER: rawEnv.ESIGN_PROVIDER || undefined,
    ESIGN_API_KEY: rawEnv.ESIGN_API_KEY || undefined,
    ESIGN_WEBHOOK_SECRET: rawEnv.ESIGN_WEBHOOK_SECRET || undefined,
    ESIGN_BASE_URL: rawEnv.ESIGN_BASE_URL || undefined,
    ESIGN_WORKFLOW_ID: rawEnv.ESIGN_WORKFLOW_ID || undefined,
    APP_BASE_URL: rawEnv.APP_BASE_URL || undefined,
    AGREEMENT_SIGN_WINDOW_HOURS: rawEnv.AGREEMENT_SIGN_WINDOW_HOURS || undefined,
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
  const razorpayPublicKeyId =
    data.NEXT_PUBLIC_RAZORPAY_KEY_ID || (keyId && keyId.startsWith('rzp_test_') ? keyId : null);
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
