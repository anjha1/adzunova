import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    email?: string;
    otpCode?: string;
  };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const { status, data } = await callAdminApi<{
    ok?: boolean;
    resetToken?: string;
    error?: string;
  }>('/internal/auth/password/verify-reset-otp', {
    method: 'POST',
    body: {
      email: body.email,
      otpCode: body.otpCode,
      ipAddress: forwardedFor || 'unknown',
    },
  });

  if (status !== 200 || !data?.ok || !data?.resetToken) {
    return NextResponse.json(
      { error: data?.error || 'Invalid or expired verification code.' },
      { status: status || 400 }
    );
  }

  return NextResponse.json({ ok: true, resetToken: data.resetToken });
}
