import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: string };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const { status, data } = await callAdminApi<{
    ok?: boolean;
    maskedDeliveryEmail?: string;
    errorCode?: string;
    retryAfterSeconds?: number;
  }>('/internal/auth/password/resend-otp', {
    method: 'POST',
    body: {
      email: body.email,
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
