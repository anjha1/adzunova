import { DEFAULT_FEE_CONFIG } from '@adzunova/money';
import { getActiveFeeConfig } from '@adzunova/payments-db';
import { AppProblemError } from '@adzunova/problem-details';

export async function resolveEffectiveFeeConfigForQuote(opts?: {
  fetchConfig?: () => Promise<Awaited<ReturnType<typeof getActiveFeeConfig>>>;
  failClosed?: boolean;
}) {
  const shouldFailClosed =
    opts?.failClosed ??
    (process.env.NODE_ENV === 'production' || process.env.RAZORPAY_MODE === 'live');
  const fetcher = opts?.fetchConfig ?? getActiveFeeConfig;

  let activeFeeConfig: Awaited<ReturnType<typeof getActiveFeeConfig>> = null;
  try {
    if (opts?.fetchConfig || process.env.MONGODB_URI) {
      activeFeeConfig = await fetcher();
    }
  } catch {
    if (shouldFailClosed) {
      throw new AppProblemError({
        status: 503,
        code: 'FEE_CONFIG_UNAVAILABLE',
        title: 'Fee Configuration Unavailable',
        detail: 'Active fee configuration database is unavailable; refusing fallback quote.',
      });
    }
    activeFeeConfig = null;
  }

  if (shouldFailClosed && !activeFeeConfig) {
    throw new AppProblemError({
      status: 503,
      code: 'FEE_CONFIG_UNAVAILABLE',
      title: 'Fee Configuration Unavailable',
      detail: 'No active fee configuration found in pay_config_versions; refusing fallback quote.',
    });
  }

  return {
    version: activeFeeConfig?.version ?? DEFAULT_FEE_CONFIG.version,
    effectiveFrom: activeFeeConfig?.effectiveFrom ?? DEFAULT_FEE_CONFIG.effectiveFrom,
    brandFeeBps: activeFeeConfig?.brandFeeBps ?? DEFAULT_FEE_CONFIG.brandFeeBps,
    creatorFeeBps: activeFeeConfig?.creatorFeeBps ?? DEFAULT_FEE_CONFIG.creatorFeeBps,
    gstBps: activeFeeConfig?.gstBps ?? DEFAULT_FEE_CONFIG.gstBps,
    gstTcsBps: activeFeeConfig?.gstTcsBps ?? DEFAULT_FEE_CONFIG.gstTcsBps,
    tdsBps: activeFeeConfig?.defaultTdsBps ?? DEFAULT_FEE_CONFIG.tdsBps,
  };
}
