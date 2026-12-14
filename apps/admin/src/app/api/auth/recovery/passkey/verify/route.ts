import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const mfaToken = req.cookies.get(getAdminCookieName('mfa'))?.value;
  if (!mfaToken) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = (await req.json().catch(() => ({}))) as {
    method?: 'recovery_code' | 'email_otp';
    code?: string;
  };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const { status, data } = await callAdminApi<{
    ok?: boolean;
    nextStep?: string;
    error?: string;
  }>('/internal/auth/recovery/passkey/verify', {
    method: 'POST',
    body: {
      sessionToken: mfaToken,
      method: body.method,
      code: body.code,
      ipAddress: forwardedFor || 'unknown',
    },
  });

  if (status !== 200 || !data?.ok) {
    return NextResponse.json(
      { error: data?.error || 'Ownership verification failed.' },
      { status: status || 401 }
    );
  }

  return NextResponse.json({ ok: true, nextPath: '/enroll' });
}
