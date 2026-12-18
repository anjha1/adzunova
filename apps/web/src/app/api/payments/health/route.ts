import { NextResponse } from 'next/server';
import {
  checkPaymentsHealth,
  getActiveFeeConfig,
  hasActiveConfigApproval,
  isPaymentFeatureEnabled,
} from '@adzunova/payments-db';
import { loadPaymentsEnv } from '@/lib/payments/env';
import { toProblemDetails } from '@adzunova/problem-details';

export async function GET() {
  try {
    const env = loadPaymentsEnv();
    const dbHealth = await checkPaymentsHealth();

    if (!dbHealth.configured || !dbHealth.reachable) {
      return NextResponse.json(
        {
          ok: false,
          status: dbHealth.configured ? 'DEGRADED' : 'NOT_CONFIGURED',
          reason: dbHealth.reason ?? 'Payments database unavailable',
          featurePayments: false,
          razorpayMode: env.razorpayMode,
          gates: {
            envFeaturePayments: env.featurePayments,
            dbFeaturePayments: false,
            featurePayments: false,
            razorpayModeReady: env.razorpayMode !== 'off',
            razorpayKeysConfigured: env.razorpayConfigured,
            publicKeyMatchesServerKey: env.publicKeyMatchesServerKey,
            razorpayWebhookConfigured: env.razorpayWebhookConfigured,
            feeConfigActive: false,
            routeReady: false,
            checkoutReady: false,
          },
        },
        { status: dbHealth.configured ? 503 : 200 }
      );
    }

    const [activeConfig, dbFeatureFlag, liveMoneyApproved] = await Promise.all([
      getActiveFeeConfig(),
      isPaymentFeatureEnabled('FEATURE_PAYMENTS'),
      hasActiveConfigApproval('RAZORPAY_LIVE_MONEY').catch(() => false),
    ]);

    const effectiveFeaturePayments = env.featurePayments && dbFeatureFlag;
    const razorpayModeReady = env.razorpayMode !== 'off';
    const feeConfigActive = Boolean(activeConfig?.version);
    const routeReady =
      razorpayModeReady && env.razorpayConfigured && env.razorpayWebhookConfigured;
    const checkoutReady =
      effectiveFeaturePayments &&
      routeReady &&
      feeConfigActive &&
      env.publicKeyMatchesServerKey;
    const publicLiveCheckoutReady =
      checkoutReady &&
      env.razorpayMode === 'live' &&
      env.isLiveKey &&
      liveMoneyApproved;

    return NextResponse.json({
      ok: true,
      status: 'READY',
      dbName: dbHealth.dbName,
      queueBackend: env.redisConfigured ? 'redis' : 'mongodb',
      featurePayments: effectiveFeaturePayments,
      razorpayMode: env.razorpayMode,
      activeFeeConfigVersion: activeConfig?.version ?? null,
      taxTreatment: activeConfig
        ? {
            version: activeConfig.version,
            gstBps: activeConfig.gstBps,
            gstTcsBps: activeConfig.gstTcsBps,
            defaultTdsBps: activeConfig.defaultTdsBps,
          }
        : null,
      liveReadiness: {
        isLiveKey: env.isLiveKey,
        liveMoneyApproved,
        payoutConfigured: env.payoutConfigured,
        razorpayxWebhookConfigured: env.razorpayxWebhookConfigured,
        publicLiveCheckoutReady,
      },
      gates: {
        envFeaturePayments: env.featurePayments,
        dbFeaturePayments: dbFeatureFlag,
        featurePayments: effectiveFeaturePayments,
        razorpayModeReady,
        razorpayKeysConfigured: env.razorpayConfigured,
        publicKeyMatchesServerKey: env.publicKeyMatchesServerKey,
        razorpayWebhookConfigured: env.razorpayWebhookConfigured,
        feeConfigActive,
        routeReady,
        checkoutReady,
      },
    });
  } catch (err) {
    const problem = toProblemDetails(err);
    return NextResponse.json(problem, { status: problem.status });
  }
}
