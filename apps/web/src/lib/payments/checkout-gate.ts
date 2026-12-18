import { AppProblemError } from '@adzunova/problem-details';
import type { ValidatedPaymentsEnv } from './env';

export function assertCheckoutAllowed(params: {
  env: ValidatedPaymentsEnv;
  dbFeatureEnabled: boolean;
  liveMoneyApproved: boolean;
  bookingId: string;
  brandId: string;
  rawEnv?: Record<string, string | undefined>;
}): { isInternalPilot: boolean } {
  const raw = params.rawEnv ?? process.env;
  const pilotBookingId = raw.PAYMENTS_LIVE_PILOT_BOOKING_ID?.trim() || '';
  const pilotBrandId = raw.PAYMENTS_LIVE_PILOT_BRAND_ID?.trim() || '';
  const isInternalPilot =
    params.env.razorpayMode === 'live' &&
    params.liveMoneyApproved &&
    ((pilotBookingId !== '' && pilotBookingId === params.bookingId) ||
      (pilotBrandId !== '' && pilotBrandId === params.brandId));

  const publicEnabled = params.env.featurePayments && params.dbFeatureEnabled;

  if (!publicEnabled && !isInternalPilot) {
    throw new AppProblemError({
      status: 503,
      code: 'FEATURE_PAYMENTS_DISABLED',
      title: 'Payments Disabled',
      detail: 'Public payment checkout is currently paused.',
    });
  }

  if (params.env.razorpayMode === 'off') {
    throw new AppProblemError({
      status: 503,
      code: 'RAZORPAY_NOT_CONFIGURED',
      title: 'Payment Gateway Not Configured',
      detail: 'RAZORPAY_MODE=off; checkout is disabled.',
    });
  }

  if (!params.env.razorpayConfigured) {
    throw new AppProblemError({
      status: 503,
      code: 'RAZORPAY_NOT_CONFIGURED',
      title: 'Razorpay Keys Missing',
      detail: 'Razorpay API key and secret are required.',
    });
  }

  if (!params.env.razorpayWebhookConfigured) {
    throw new AppProblemError({
      status: 503,
      code: 'RAZORPAY_WEBHOOK_NOT_CONFIGURED',
      title: 'Webhook Secret Not Configured',
      detail: 'RAZORPAY_WEBHOOK_SECRET is required before starting Razorpay checkout.',
    });
  }

  if (!params.env.publicKeyMatchesServerKey) {
    throw new AppProblemError({
      status: 500,
      code: 'RAZORPAY_PUBLIC_KEY_MISMATCH',
      title: 'Razorpay Key Configuration Mismatch',
      detail: 'NEXT_PUBLIC_RAZORPAY_KEY_ID does not match the server Razorpay key ID.',
    });
  }

  if (params.env.razorpayMode === 'live' && !params.liveMoneyApproved) {
    throw new AppProblemError({
      status: 403,
      code: 'RAZORPAY_LIVE_KEY_REFUSED',
      title: 'Live Checkout Approval Required',
      detail: 'Live checkout requires an active RAZORPAY_LIVE_MONEY approval record.',
    });
  }

  return { isInternalPilot };
}
