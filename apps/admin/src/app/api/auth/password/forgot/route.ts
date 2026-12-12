import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: string };
  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();

  const { status, data } = await callAdminApi<{ ok?: boolean; errorCode?: string }>(
    '/internal/auth/password/forgot',
    {
      method: 'POST',
      body: {
        email: body.email,
        ipAddress: forwardedFor || 'unknown',
      },
    }
  );

  if (status === 429) {
    return NextResponse.json({ errorCode: 'rate_limited' }, { status: 429 });
  }

  return NextResponse.json({ ok: data?.ok ?? true });
}
