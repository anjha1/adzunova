import { NextRequest, NextResponse } from 'next/server';
import { callAdminApi } from '@/lib/admin-api-client';
import { getAdminCookieName } from '@/lib/cookies';

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { purpose?: 'authentication' | 'step_up' };
  const purpose = body.purpose === 'step_up' ? 'step_up' : 'authentication';
  const token =
    purpose === 'step_up'
      ? req.cookies.get(getAdminCookieName('session'))?.value
      : req.cookies.get(getAdminCookieName('mfa'))?.value;

  if (!token) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { status, data } = await callAdminApi<Record<string, unknown>>(
    '/internal/auth/webauthn/auth/options',
    {
      method: 'POST',
      body: { sessionToken: token, purpose },
    }
  );

  return NextResponse.json(data ?? { error: 'Failed' }, { status });
}
