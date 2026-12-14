import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    password?: string;
  };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const { status, data } = await callAdminApi<{
    ok?: boolean;
    otpRequired?: boolean;
    maskedDeliveryEmail?: string;
    errorCode?: string;
    retryAfterSeconds?: number;
  }>('/internal/auth/password/login', {
    method: 'POST',
    body: {
      email: body.email,
      password: body.password,
      ipAddress: forwardedFor || 'unknown',
    },
  });

  if (status !== 200 || !data?.ok) {
    return NextResponse.json(
      {
        errorCode: data?.errorCode || 'invalid_credentials',
        retryAfterSeconds: data?.retryAfterSeconds,
      },
      { status: status || 401 }
    );
  }

  return NextResponse.json({
    ok: true,
    otpRequired: true,
    maskedDeliveryEmail: data.maskedDeliveryEmail,
  });
}
