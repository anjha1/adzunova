import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const mfaToken = req.cookies.get(getAdminCookieName('mfa'))?.value;
  if (!mfaToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const { status, data } = await callAdminApi<{
    ok?: boolean;
    maskedDeliveryEmail?: string;
    errorCode?: string;
    retryAfterSeconds?: number;
  }>('/internal/auth/recovery/passkey/send-otp', {
    method: 'POST',
    body: {
      sessionToken: mfaToken,
      ipAddress: forwardedFor || 'unknown',
    },
  });

  if (status !== 200 || !data?.ok) {
    return NextResponse.json(
      {
        errorCode: data?.errorCode || 'email_unavailable',
        retryAfterSeconds: data?.retryAfterSeconds,
      },
      { status: status || 503 }
    );
  }

  return NextResponse.json({
    ok: true,
    maskedDeliveryEmail: data.maskedDeliveryEmail,
  });
}
