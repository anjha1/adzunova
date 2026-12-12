import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    otpCode?: string;
    resetToken?: string;
    newPassword?: string;
  };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const { status, data } = await callAdminApi<{ ok?: boolean; error?: string }>(
    '/internal/auth/password/reset',
    {
      method: 'POST',
      body: {
        email: body.email,
        otpCode: body.otpCode,
        resetToken: body.resetToken,
        newPassword: body.newPassword,
        ipAddress: forwardedFor || 'unknown',
      },
    }
  );

  if (status !== 200 || !data?.ok) {
    return NextResponse.json(
      { error: data?.error || 'Password reset failed.' },
      { status: status || 400 }
    );
  }

  return NextResponse.json({ ok: true });
}
